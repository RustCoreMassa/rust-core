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
//   addWriter / removeWriter(table: string, writer: string)
//   transferTable(table: string, newOwner: string)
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
import { Schema, Table, decodeRow } from '../lib/tables';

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

// ------------------------------------------------------------------------------- internals --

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
