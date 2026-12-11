// RustCore Tables: a table kept in the calling contract's datastore (docs/TABLES.md).
//
// Every write changes the row and all its index entries in the same call, so a reader never sees
// an index that points at a missing row or at an old value. Storage is paid by the contract, as
// for any write: callers send the MAS (see the generic rc-tables contract for one way).
//
// Changing a table (ALTER):
// - addColumn: appended to the schema; existing rows read the column's default (or null) at once,
//   with no write. rewriteRows stores the default in rows, in batches, when wanted.
// - addIndex on a table with rows: the index is marked building. New writes already maintain it;
//   buildIndex adds the entries of existing rows in batches (the SDK's migration tool pages
//   through the row keys and sends them), and finishIndex opens it to readers once every row has
//   its entry, which a counter proves.
// - dropIndex: gone from the schema at once (readers stop using it); its keys are deleted in
//   batches by purgeIndex.
//
// Contracts should read the stored schema at run time (`Table.open`), so that they follow these
// changes; `Table.define` is for the constructor, with `install`.
import { bytesToU64, stringToBytes, u64ToBytes } from '@massalabs/as-types';
import { Storage } from '@massalabs/massa-as-sdk';
import {
  MAX_KEY_LENGTH,
  Row,
  assertRow,
  bytesEqual,
  compareBytes,
  concat,
  countKey,
  decodeRow,
  encodeRow,
  indexPart,
  indexPrefix,
  keyPart,
  rowPrefix,
  schemaKey,
  startsWith,
} from './codec';
import { Column, Index, Schema, fixedSize } from './schema';

const EMPTY = new StaticArray<u8>(0);

/** Entries a building index already has, `rct:v1:b:<table>:<index>`, u64. */
export function buildCountKey(table: string, index: string): StaticArray<u8> {
  return stringToBytes('rct:v1:b:' + table + ':' + index);
}

export class Table {
  constructor(readonly schema: Schema) {}

  /** A table defined in code, e.g. `Table.define('orders', [...], 'id', [...])`. */
  static define(name: string, columns: Column[], primaryKey: string, indexes: Index[] = []): Table {
    return new Table(new Schema(name, columns, primaryKey, indexes));
  }

  /** The table as stored, with every change made since it was installed. */
  static open(name: string): Table {
    const key = schemaKey(name);
    assert(Storage.has(key), 'Unknown table ' + name);
    return new Table(Schema.deserialize(name, Storage.get(key)));
  }

  static exists(name: string): bool {
    return Storage.has(schemaKey(name));
  }

  get name(): string {
    return this.schema.table;
  }

  /** Publishes a new table, in the contract's constructor (or when a user creates one). */
  install(): void {
    assert(!Table.exists(this.name), 'Table ' + this.name + ' already exists');
    this.saveSchema();
    Storage.set(countKey(this.name), u64ToBytes(0));
  }

  /** Position of a column, for the Row getters. */
  col(name: string): i32 {
    const p = this.schema.position(name);
    assert(p >= 0, 'Unknown column ' + name);
    return p;
  }

  count(): u64 {
    return readU64(countKey(this.name));
  }

  has(pk: StaticArray<u8>): bool {
    return Storage.has(this.rowKey(pk));
  }

  /** The row with this primary key (its value from Val), or null. */
  get(pk: StaticArray<u8>): Row | null {
    const key = this.rowKey(pk);
    if (!Storage.has(key)) return null;
    return decodeRow(this.schema, Storage.get(key));
  }

  insert(row: Row): void {
    assertRow(this.schema, row);
    const key = this.rowKey(row.raw(this.schema.pk));
    assert(!Storage.has(key), 'A row with this primary key already exists');
    Storage.set(key, encodeRow(this.schema, row));
    for (let i = 0; i < this.schema.indexes.length; i++) {
      const idx = this.schema.indexes[i];
      const k = this.indexKey(idx, row);
      if (idx.building) {
        if (Storage.has(k)) continue;
        this.addBuilt(idx, 1);
      }
      Storage.set(k, EMPTY);
    }
    this.addCount(1);
  }

  /** Replaces a row; only the index entries whose values changed are rewritten. */
  update(row: Row): void {
    assertRow(this.schema, row);
    const key = this.rowKey(row.raw(this.schema.pk));
    assert(Storage.has(key), 'No row with this primary key');
    const old = decodeRow(this.schema, Storage.get(key));
    for (let i = 0; i < this.schema.indexes.length; i++) {
      const idx = this.schema.indexes[i];
      const before = this.indexKey(idx, old);
      const after = this.indexKey(idx, row);
      if (idx.building) {
        // The row may not have its entry yet: count the one this write creates.
        const had = Storage.has(before);
        if (had && !bytesEqual(before, after)) Storage.del(before);
        if (!had) this.addBuilt(idx, 1);
        Storage.set(after, EMPTY);
        continue;
      }
      if (bytesEqual(before, after)) continue;
      Storage.del(before);
      Storage.set(after, EMPTY);
    }
    Storage.set(key, encodeRow(this.schema, row));
  }

  /** Inserts the row, or updates it when its primary key exists. */
  upsert(row: Row): void {
    assertRow(this.schema, row);
    if (this.has(row.raw(this.schema.pk))) this.update(row);
    else this.insert(row);
  }

  delete(pk: StaticArray<u8>): void {
    const key = this.rowKey(pk);
    assert(Storage.has(key), 'No row with this primary key');
    const old = decodeRow(this.schema, Storage.get(key));
    for (let i = 0; i < this.schema.indexes.length; i++) {
      const idx = this.schema.indexes[i];
      const k = this.indexKey(idx, old);
      if (idx.building) {
        if (!Storage.has(k)) continue;
        this.addBuilt(idx, -1);
      }
      Storage.del(k);
    }
    Storage.del(key);
    this.addCount(-1);
  }

  // ------------------------------------------------------------------------------- ALTER --

  /** Appends a column; it must be nullable or have a default, which existing rows read. */
  addColumn(column: Column): void {
    assert(column.nullable || column.defaultValue != null, 'A new column needs a default or must be nullable');
    const columns = this.schema.columns.slice(0);
    columns.push(column);
    this.replaceSchema(columns, this.schema.indexes);
  }

  /**
   * Adds an index. On an empty table it is ready at once; otherwise it is building until
   * buildIndex has covered every row and finishIndex is called.
   */
  addIndex(index: Index): void {
    // Keys of a dropped index of the same name must be purged first.
    const leftovers = Storage.getKeys(indexPrefix(this.name, index.name));
    assert(leftovers.length == 0, 'Purge the old index ' + index.name + ' first');
    const indexes = this.schema.indexes.slice(0);
    index.building = this.count() > 0;
    indexes.push(index);
    this.replaceSchema(this.schema.columns, indexes);
    if (index.building) Storage.set(buildCountKey(this.name, index.name), u64ToBytes(0));
  }

  /**
   * Adds the index entries of these rows (primary keys from Val), skipping rows that have one
   * and keys with no row. Returns how many rows the index covers now.
   */
  buildIndex(name: string, pks: StaticArray<u8>[]): u64 {
    const idx = this.index(name);
    assert(idx.building, 'Index ' + name + ' is already built');
    for (let i = 0; i < pks.length; i++) {
      const key = this.rowKey(pks[i]);
      if (!Storage.has(key)) continue;
      const k = this.indexKey(idx, decodeRow(this.schema, Storage.get(key)));
      if (Storage.has(k)) continue;
      Storage.set(k, EMPTY);
      this.addBuilt(idx, 1);
    }
    return readU64(buildCountKey(this.name, name));
  }

  /** Opens a building index to readers, once it covers every row. */
  finishIndex(name: string): void {
    const idx = this.index(name);
    assert(idx.building, 'Index ' + name + ' is already built');
    const built = readU64(buildCountKey(this.name, name));
    const rows = this.count();
    assert(built == rows, 'Index ' + name + ' covers ' + built.toString() + ' of ' + rows.toString() + ' rows');
    idx.building = false;
    this.replaceSchema(this.schema.columns, this.schema.indexes);
    Storage.del(buildCountKey(this.name, name));
  }

  /** Removes an index from the schema at once; purgeIndex then deletes its keys. */
  dropIndex(name: string): void {
    const idx = this.index(name);
    const indexes: Index[] = [];
    for (let i = 0; i < this.schema.indexes.length; i++) {
      if (this.schema.indexes[i].name != name) indexes.push(this.schema.indexes[i]);
    }
    if (idx.building) Storage.del(buildCountKey(this.name, name));
    this.replaceSchema(this.schema.columns, indexes);
  }

  /** Deletes keys of a dropped index (listed by the SDK's migration tool). Returns how many. */
  purgeIndex(name: string, keys: StaticArray<u8>[]): i32 {
    for (let i = 0; i < this.schema.indexes.length; i++) {
      assert(this.schema.indexes[i].name != name, 'Index ' + name + ' is in use: drop it first');
    }
    const prefix = indexPrefix(this.name, name);
    let n = 0;
    for (let i = 0; i < keys.length; i++) {
      assert(startsWith(keys[i], prefix), 'Not a key of index ' + name);
      if (!Storage.has(keys[i])) continue;
      Storage.del(keys[i]);
      n++;
    }
    return n;
  }

  /** Stores these rows again in the current format, writing defaults of added columns. */
  rewriteRows(pks: StaticArray<u8>[]): void {
    for (let i = 0; i < pks.length; i++) {
      const key = this.rowKey(pks[i]);
      if (!Storage.has(key)) continue;
      const stored = Storage.get(key);
      const data = encodeRow(this.schema, decodeRow(this.schema, stored));
      if (!bytesEqual(stored, data)) Storage.set(key, data);
    }
  }

  // ------------------------------------------------------------------------ for contracts --

  /**
   * Rows whose leading index columns equal `values` (nulls allowed), in index order, at most
   * `limit`. For use inside contracts; apps query through the SDK, which pages without limit.
   * The node returns at most 500 keys to a contract per call.
   */
  findBy(index: string, values: Array<StaticArray<u8> | null>, limit: i32 = 100): Row[] {
    const idx = this.index(index);
    assert(!idx.building, 'Index ' + index + ' is still building');
    assert(values.length <= idx.positions.length, 'More values than index columns');
    let prefix = indexPrefix(this.name, idx.name);
    for (let i = 0; i < values.length; i++) {
      const type = this.schema.columns[idx.positions[i]].type;
      prefix = concat(prefix, indexPart(type, values[i], idx.desc));
    }
    const keys = Storage.getKeys(prefix);
    // Kept exact and sorted here: the node does both, the test VM does neither.
    const matching: StaticArray<u8>[] = [];
    for (let i = 0; i < keys.length; i++) if (startsWith(keys[i], prefix)) matching.push(keys[i]);
    matching.sort((a, b) => compareBytes(a, b));
    const rows: Row[] = [];
    const head = indexPrefix(this.name, idx.name).length;
    for (let i = 0; i < matching.length && rows.length < limit; i++) {
      const pkPart = this.pkPartOf(idx, matching[i], head);
      rows.push(decodeRow(this.schema, Storage.get(concat(rowPrefix(this.name), pkPart))));
    }
    return rows;
  }

  // --------------------------------------------------------------------------- internals --

  private index(name: string): Index {
    for (let i = 0; i < this.schema.indexes.length; i++) {
      if (this.schema.indexes[i].name == name) return this.schema.indexes[i];
    }
    assert(false, 'Unknown index ' + name);
    return this.schema.indexes[0];
  }

  /** Validates and stores a changed schema, one revision up. */
  private replaceSchema(columns: Column[], indexes: Index[]): void {
    const building: bool[] = [];
    for (let i = 0; i < indexes.length; i++) building.push(indexes[i].building);
    const next = new Schema(this.name, columns, this.schema.columns[this.schema.pk].name, indexes);
    for (let i = 0; i < indexes.length; i++) next.indexes[i].building = building[i];
    // Updated in place, for callers holding this table.
    this.schema.columns = next.columns;
    this.schema.indexes = next.indexes;
    this.schema.revision = this.schema.revision + 1;
    this.saveSchema();
  }

  private saveSchema(): void {
    Storage.set(schemaKey(this.name), this.schema.serialize());
  }

  private rowKey(pk: StaticArray<u8>): StaticArray<u8> {
    const type = this.schema.columns[this.schema.pk].type;
    const key = concat(rowPrefix(this.name), keyPart(type, pk));
    assert(key.length <= MAX_KEY_LENGTH, 'The primary key is too long');
    return key;
  }

  private indexKey(idx: Index, row: Row): StaticArray<u8> {
    let key = indexPrefix(this.name, idx.name);
    for (let i = 0; i < idx.positions.length; i++) {
      const p = idx.positions[i];
      key = concat(key, indexPart(this.schema.columns[p].type, row.values[p], idx.desc));
    }
    const pkType = this.schema.columns[this.schema.pk].type;
    key = concat(key, keyPart(pkType, row.raw(this.schema.pk)));
    assert(key.length <= MAX_KEY_LENGTH, 'Index ' + idx.name + ': the key is too long');
    return key;
  }

  /** The primary key part at the end of an index key, after the index's values. */
  private pkPartOf(idx: Index, key: StaticArray<u8>, head: i32): StaticArray<u8> {
    let o = head;
    const nullMark: u8 = idx.desc ? 0xff : 0;
    const end: u8 = idx.desc ? 0xff : 0;
    for (let i = 0; i < idx.positions.length; i++) {
      const c = this.schema.columns[idx.positions[i]];
      const mark = key[o++];
      if (mark == nullMark) continue;
      const size = fixedSize(c.type);
      if (size > 0) o += size;
      else {
        while (key[o] != end) o++;
        o++;
      }
    }
    const out = new StaticArray<u8>(key.length - o);
    for (let i = 0; i < out.length; i++) out[i] = key[o + i];
    return out;
  }

  private addCount(delta: i64): void {
    Storage.set(countKey(this.name), u64ToBytes(u64(i64(this.count()) + delta)));
  }

  private addBuilt(idx: Index, delta: i64): void {
    const key = buildCountKey(this.name, idx.name);
    Storage.set(key, u64ToBytes(u64(i64(readU64(key)) + delta)));
  }
}

function readU64(key: StaticArray<u8>): u64 {
  return Storage.has(key) ? bytesToU64(Storage.get(key)) : 0;
}
