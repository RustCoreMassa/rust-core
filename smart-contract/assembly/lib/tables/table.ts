// RustCore Tables: a table kept in the calling contract's datastore (docs/TABLES.md).
//
// Every write changes the row and all its index entries in the same call, so a reader never sees
// an index that points at a missing row or at an old value. Storage is paid by the contract, as
// for any write: callers send the MAS (see the generic rc-tables contract for one way).
import { bytesToU64, u64ToBytes } from '@massalabs/as-types';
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

export class Table {
  constructor(readonly schema: Schema) {}

  /** A table defined in code, e.g. `Table.define('orders', [...], 'id', [...])`. */
  static define(name: string, columns: Column[], primaryKey: string, indexes: Index[] = []): Table {
    return new Table(new Schema(name, columns, primaryKey, indexes));
  }

  /** A table read from its stored schema, e.g. in a contract that hosts tables for others. */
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

  /**
   * Publishes the schema, in the contract's constructor. Again later with the same definition is
   * harmless; a different definition is refused (v1 has no schema changes).
   */
  install(): void {
    const key = schemaKey(this.name);
    const data = this.schema.serialize();
    if (Storage.has(key)) {
      assert(bytesEqual(Storage.get(key), data), 'Table ' + this.name + ' exists with another schema');
      return;
    }
    Storage.set(key, data);
    Storage.set(countKey(this.name), u64ToBytes(0));
  }

  /** Position of a column, for the Row getters. */
  col(name: string): i32 {
    const p = this.schema.position(name);
    assert(p >= 0, 'Unknown column ' + name);
    return p;
  }

  count(): u64 {
    const key = countKey(this.name);
    return Storage.has(key) ? bytesToU64(Storage.get(key)) : 0;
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
      Storage.set(this.indexKey(this.schema.indexes[i], row), EMPTY);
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
      Storage.del(this.indexKey(this.schema.indexes[i], old));
    }
    Storage.del(key);
    this.addCount(-1);
  }

  /**
   * Rows whose leading index columns equal `values` (nulls allowed), in index order, at most
   * `limit`. For use inside contracts; apps query through the SDK, which pages without limit.
   * The node returns at most 500 keys to a contract per call.
   */
  findBy(index: string, values: Array<StaticArray<u8> | null>, limit: i32 = 100): Row[] {
    const idx = this.index(index);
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

  private index(name: string): Index {
    for (let i = 0; i < this.schema.indexes.length; i++) {
      if (this.schema.indexes[i].name == name) return this.schema.indexes[i];
    }
    assert(false, 'Unknown index ' + name);
    return this.schema.indexes[0];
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
}
