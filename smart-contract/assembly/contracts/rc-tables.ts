// RC-Tables v1 — a contract that hosts RustCore Tables for anyone (docs/TABLES.md).
//
// Anyone creates a table by sending its schema; the creator owns it and decides who else may
// write. Rows are stored in this contract's datastore in the RustCore Tables format, so the
// TypeScript SDK reads and queries them straight from the node, like any contract built on the
// library.
//
// Every write is paid by its caller: the MAS sent must cover the storage the call consumed
// (measured from the contract's balance); the rest is refunded, and so is storage the call freed.
//
// Args (massa-web3 Args):
//   createTable(name: string, schema: bytes)
//   insert / update / upsert(table: string, row: bytes)      row in the Tables row format
//   remove(table: string, pk: bytes)                         pk value in row encoding
//   insertMany / updateMany / upsertMany(table: string, rows: list)   batches, up to 500 rows
//   removeMany(table: string, pks: list)
//   addWriter / removeWriter(table: string, writer: string)
//   transferTable(table: string, newOwner: string)
// Changing a table (owner only):
//   addColumn(table: string, column: bytes)                 column in the schema's column format
//   addIndex(table: string, index: string, columns: string, desc: bool)   columns comma-separated
//   dropIndex(table: string, index: string)
// Migrations (owner or writers; the SDK's migration tool sends them in batches):
//   buildIndex(table: string, index: string, pks: list)    list = u32 count, then bytes each
//   finishIndex(table: string, index: string)
//   purgeIndex(table: string, index: string, keys: list)
//   rewriteRows(table: string, pks: list)
import { Args, bytesToString, stringToBytes } from '@massalabs/as-types';
import {
  Context,
  Storage,
  balance,
  createEvent,
  generateEvent,
  isDeployingContract,
  transferCoins,
  validateAddress,
} from '@massalabs/massa-as-sdk';
import { Index, Reader, Schema, Table, decodeRow, readColumn } from '../lib/tables';

export const TEMPLATE_NAME = 'RC-Tables';
export const TEMPLATE_VERSION = '1.0.0';

function ownerKey(table: string): StaticArray<u8> {
  return stringToBytes('rct:v1:o:' + table);
}

function writerKey(table: string, writer: string): StaticArray<u8> {
  return stringToBytes('rct:v1:w:' + table + ':' + writer);
}

export function constructor(_: StaticArray<u8>): void {
  assert(isDeployingContract(), 'constructor can only run at deploy time');
}

/** `RC-Tables 1.0.0`, as bytes. */
export function templateInfo(_: StaticArray<u8>): StaticArray<u8> {
  return stringToBytes(TEMPLATE_NAME + ' ' + TEMPLATE_VERSION);
}

export function createTable(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('name is missing or invalid');
  const data = args.nextBytes().expect('schema is missing or invalid');
  assert(!Table.exists(name), 'This table name is taken');
  const table = new Table(Schema.deserialize(name, data));
  table.install();
  const owner = Context.caller().toString();
  Storage.set(ownerKey(name), stringToBytes(owner));
  generateEvent(createEvent('TABLE_CREATED', [name, owner]));
  settle(before);
}

export function insert(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const data = args.nextBytes().expect('row is missing or invalid');
  table.insert(decodeRow(table.schema, data));
  settle(before);
}

export function update(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const data = args.nextBytes().expect('row is missing or invalid');
  table.update(decodeRow(table.schema, data));
  settle(before);
}

export function upsert(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const data = args.nextBytes().expect('row is missing or invalid');
  table.upsert(decodeRow(table.schema, data));
  settle(before);
}

export function remove(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const pk = args.nextBytes().expect('pk is missing or invalid');
  table.delete(pk);
  settle(before);
}

// Batches: what the SDK's bulk tools send, one call per batch.

export function insertMany(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const rows = nextList(args, 'rows');
  for (let i = 0; i < rows.length; i++) table.insert(decodeRow(table.schema, rows[i]));
  settle(before);
}

export function updateMany(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const rows = nextList(args, 'rows');
  for (let i = 0; i < rows.length; i++) table.update(decodeRow(table.schema, rows[i]));
  settle(before);
}

export function upsertMany(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const rows = nextList(args, 'rows');
  for (let i = 0; i < rows.length; i++) table.upsert(decodeRow(table.schema, rows[i]));
  settle(before);
}

export function removeMany(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const pks = nextList(args, 'pks');
  for (let i = 0; i < pks.length; i++) table.delete(pks[i]);
  settle(before);
}

export function addWriter(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('table is missing or invalid');
  const writer = args.nextString().expect('writer is missing or invalid');
  onlyTableOwner(name);
  assert(validateAddress(writer), 'writer is not a valid address');
  Storage.set(writerKey(name, writer), new StaticArray<u8>(0));
  generateEvent(createEvent('WRITER_ADDED', [name, writer]));
  settle(before);
}

export function removeWriter(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('table is missing or invalid');
  const writer = args.nextString().expect('writer is missing or invalid');
  onlyTableOwner(name);
  const key = writerKey(name, writer);
  assert(Storage.has(key), 'Not a writer of this table');
  Storage.del(key);
  generateEvent(createEvent('WRITER_REMOVED', [name, writer]));
  settle(before);
}

export function transferTable(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('table is missing or invalid');
  const newOwner = args.nextString().expect('newOwner is missing or invalid');
  onlyTableOwner(name);
  assert(validateAddress(newOwner), 'newOwner is not a valid address');
  Storage.set(ownerKey(name), stringToBytes(newOwner));
  generateEvent(createEvent('TABLE_TRANSFERRED', [name, newOwner]));
  settle(before);
}

// ------------------------------------------------------------------------------------ alter --

export function addColumn(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('table is missing or invalid');
  const data = args.nextBytes().expect('column is missing or invalid');
  onlyTableOwner(name);
  const r = new Reader(data);
  const column = readColumn(r);
  assert(r.done(), 'Trailing bytes after the column');
  Table.open(name).addColumn(column);
  generateEvent(createEvent('COLUMN_ADDED', [name, column.name]));
  settle(before);
}

export function addIndex(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('table is missing or invalid');
  const index = args.nextString().expect('index is missing or invalid');
  const columns = args.nextString().expect('columns is missing or invalid');
  const desc = args.nextBool().expect('desc is missing or invalid');
  onlyTableOwner(name);
  Table.open(name).addIndex(Index.on(index, columns.split(','), desc));
  generateEvent(createEvent('INDEX_ADDED', [name, index]));
  settle(before);
}

export function dropIndex(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const name = args.nextString().expect('table is missing or invalid');
  const index = args.nextString().expect('index is missing or invalid');
  onlyTableOwner(name);
  Table.open(name).dropIndex(index);
  generateEvent(createEvent('INDEX_DROPPED', [name, index]));
  settle(before);
}

export function buildIndex(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const index = args.nextString().expect('index is missing or invalid');
  const built = table.buildIndex(index, nextList(args, 'pks'));
  generateEvent(createEvent('INDEX_PROGRESS', [table.name, index, built.toString(), table.count().toString()]));
  settle(before);
}

export function finishIndex(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const index = args.nextString().expect('index is missing or invalid');
  table.finishIndex(index);
  generateEvent(createEvent('INDEX_READY', [table.name, index]));
  settle(before);
}

export function purgeIndex(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  const index = args.nextString().expect('index is missing or invalid');
  table.purgeIndex(index, nextList(args, 'keys'));
  settle(before);
}

export function rewriteRows(binaryArgs: StaticArray<u8>): void {
  const before = balance();
  const args = new Args(binaryArgs);
  const table = writable(args.nextString().expect('table is missing or invalid'));
  table.rewriteRows(nextList(args, 'pks'));
  settle(before);
}

// ------------------------------------------------------------------------------- internals --

/** A list argument: u32 count, then each item as bytes. At most 500 items per call. */
function nextList(args: Args, what: string): StaticArray<u8>[] {
  const n = args.nextU32().expect(what + ' is missing or invalid');
  assert(n <= 500, 'At most 500 ' + what + ' per call');
  const out: StaticArray<u8>[] = [];
  for (let i: u32 = 0; i < n; i++) out.push(args.nextBytes().expect(what + ' is invalid'));
  return out;
}

function tableOwner(name: string): string {
  const key = ownerKey(name);
  assert(Storage.has(key), 'Unknown table ' + name);
  return bytesToString(Storage.get(key));
}

function onlyTableOwner(name: string): void {
  assert(Context.caller().toString() == tableOwner(name), 'Caller is not the table owner');
}

/** The table, if the caller may write to it: its owner or one of its writers. */
function writable(name: string): Table {
  const caller = Context.caller().toString();
  assert(
    caller == tableOwner(name) || Storage.has(writerKey(name, caller)),
    'Caller may not write to this table',
  );
  return Table.open(name);
}

/** Charges the caller for the storage the call consumed, refunds the rest (and freed storage). */
function settle(before: u64): void {
  const after = balance();
  const sent = i64(Context.transferredCoins());
  const consumed = i64(before) - i64(after);
  assert(sent >= consumed, 'Not enough MAS for storage');
  const refund = sent - consumed;
  if (refund > 0) transferCoins(Context.caller(), u64(refund));
}
