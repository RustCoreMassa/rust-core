// Writes to a MemoryDatastore exactly as the AssemblyScript library writes on chain
// (smart-contract/assembly/lib/tables/table.ts), ALTER and migrations included. For tests, demos
// and trying a schema or a migration locally before running it on chain.
import { Reader, compareBytes, concat, fromLe, fromUtf8, leBytes, startsWith, utf8 } from './bytes';
import {
  RowData,
  Value,
  countKey,
  decodeRow,
  decodeValue,
  encodeRow,
  indexKey,
  indexPrefix,
  keyPart,
  rowKey,
  rowPrefix,
  schemaKey,
} from './codec';
import { MemoryDatastore } from './reader';
import { ColumnDef, Index, IndexDef, Schema, TableDef, readColumn } from './schema';

const EMPTY = new Uint8Array(0);

export const buildCountKey = (table: string, index: string): Uint8Array => utf8(`rct:v1:b:${table}:${index}`);

export class LocalTable {
  schema: Schema;

  /** Installs a new table in the store. */
  constructor(
    readonly store: MemoryDatastore,
    def: TableDef | Schema,
  ) {
    this.schema = def instanceof Schema ? def : new Schema(def);
    const key = schemaKey(this.schema.name);
    if (store.has(key)) throw new Error(`Table ${this.schema.name} already exists`);
    store.set(key, this.schema.serialize());
    store.set(countKey(this.schema.name), leBytes(0n, 8));
  }

  /** A table already in the store, as stored. */
  static open(store: MemoryDatastore, name: string): LocalTable {
    const data = store.get(schemaKey(name));
    if (!data) throw new Error(`Unknown table ${name}`);
    const t = Object.create(LocalTable.prototype) as LocalTable;
    Object.assign(t, { store, schema: Schema.deserialize(name, data) });
    return t;
  }

  private get name(): string {
    return this.schema.name;
  }

  count(): number {
    return Number(fromLe(this.store.get(countKey(this.name))!));
  }

  insert(row: RowData): void {
    const key = rowKey(this.schema, row[this.schema.primaryKey.name] ?? null);
    if (this.store.has(key)) throw new Error('A row with this primary key already exists');
    this.store.set(key, encodeRow(this.schema, row));
    for (const idx of this.schema.indexes) {
      const k = indexKey(this.schema, idx, row);
      if (idx.building) {
        if (this.store.has(k)) continue;
        this.addBuilt(idx, 1);
      }
      this.store.set(k, EMPTY);
    }
    this.addCount(1);
  }

  update(row: RowData): void {
    const key = rowKey(this.schema, row[this.schema.primaryKey.name] ?? null);
    const stored = this.store.get(key);
    if (!stored) throw new Error('No row with this primary key');
    const old = decodeRow(this.schema, stored);
    const data = encodeRow(this.schema, row);
    for (const idx of this.schema.indexes) {
      const before = indexKey(this.schema, idx, old);
      const after = indexKey(this.schema, idx, row);
      const same = compareBytes(before, after) === 0;
      if (idx.building) {
        const had = this.store.has(before);
        if (had && !same) this.store.delete(before);
        if (!had) this.addBuilt(idx, 1);
        this.store.set(after, EMPTY);
        continue;
      }
      if (same) continue;
      this.store.delete(before);
      this.store.set(after, EMPTY);
    }
    this.store.set(key, data);
  }

  upsert(row: RowData): void {
    if (this.store.has(rowKey(this.schema, row[this.schema.primaryKey.name] ?? null))) this.update(row);
    else this.insert(row);
  }

  delete(pk: Value): void {
    const key = rowKey(this.schema, pk);
    const stored = this.store.get(key);
    if (!stored) throw new Error('No row with this primary key');
    const old = decodeRow(this.schema, stored);
    for (const idx of this.schema.indexes) {
      const k = indexKey(this.schema, idx, old);
      if (idx.building) {
        if (!this.store.has(k)) continue;
        this.addBuilt(idx, -1);
      }
      this.store.delete(k);
    }
    this.store.delete(key);
    this.addCount(-1);
  }

  // ------------------------------------------------------------------------------- ALTER --

  addColumn(column: ColumnDef): void {
    if (!column.nullable && !column.defaultBytes) throw new Error('A new column needs a default or must be nullable');
    this.replace({ columns: [...this.schema.def.columns, column] });
  }

  addIndex(index: IndexDef): void {
    if (this.store.keysWithPrefix(indexPrefix(this.name, index.name)).length > 0) {
      throw new Error(`Purge the old index ${index.name} first`);
    }
    const building = this.count() > 0;
    this.replace({ indexes: [...(this.schema.def.indexes ?? []), { ...index, building }] });
    if (building) this.store.set(buildCountKey(this.name, index.name), leBytes(0n, 8));
  }

  buildIndex(name: string, pks: Uint8Array[]): number {
    const idx = this.index(name);
    if (!idx.building) throw new Error(`Index ${name} is already built`);
    for (const pk of pks) {
      const stored = this.store.get(this.rowKeyOfPayload(pk));
      if (!stored) continue;
      const k = indexKey(this.schema, idx, decodeRow(this.schema, stored));
      if (this.store.has(k)) continue;
      this.store.set(k, EMPTY);
      this.addBuilt(idx, 1);
    }
    return this.built(name);
  }

  finishIndex(name: string): void {
    const idx = this.index(name);
    if (!idx.building) throw new Error(`Index ${name} is already built`);
    if (this.built(name) !== this.count()) {
      throw new Error(`Index ${name} covers ${this.built(name)} of ${this.count()} rows`);
    }
    this.replace({
      indexes: (this.schema.def.indexes ?? []).map((i) => (i.name === name ? { ...i, building: false } : i)),
    });
    this.store.delete(buildCountKey(this.name, name));
  }

  dropIndex(name: string): void {
    const idx = this.index(name);
    if (idx.building) this.store.delete(buildCountKey(this.name, name));
    this.replace({ indexes: (this.schema.def.indexes ?? []).filter((i) => i.name !== name) });
  }

  purgeIndex(name: string, keys: Uint8Array[]): number {
    if (this.schema.indexes.some((i) => i.name === name)) throw new Error(`Index ${name} is in use: drop it first`);
    const prefix = indexPrefix(this.name, name);
    let n = 0;
    for (const k of keys) {
      if (!startsWith(k, prefix)) throw new Error(`Not a key of index ${name}`);
      if (!this.store.has(k)) continue;
      this.store.delete(k);
      n++;
    }
    return n;
  }

  rewriteRows(pks: Uint8Array[]): void {
    for (const pk of pks) {
      const key = this.rowKeyOfPayload(pk);
      const stored = this.store.get(key);
      if (!stored) continue;
      const data = encodeRow(this.schema, decodeRow(this.schema, stored));
      if (compareBytes(stored, data) !== 0) this.store.set(key, data);
    }
  }

  // --------------------------------------------------------------------------- internals --

  private index(name: string): Index {
    return this.schema.index(name);
  }

  private built(name: string): number {
    const v = this.store.get(buildCountKey(this.name, name));
    return v ? Number(fromLe(v)) : 0;
  }

  private rowKeyOfPayload(pk: Uint8Array): Uint8Array {
    return concat(rowPrefix(this.name), keyPart(this.schema.primaryKey.type, pk));
  }

  private replace(change: Partial<TableDef>): void {
    this.schema = new Schema({ ...this.schema.def, ...change, revision: this.schema.revision + 1 });
    this.store.set(schemaKey(this.name), this.schema.serialize());
  }

  private addCount(delta: number): void {
    this.store.set(countKey(this.name), leBytes(BigInt(this.count() + delta), 8));
  }

  private addBuilt(idx: Index, delta: number): void {
    this.store.set(buildCountKey(this.name, idx.name), leBytes(BigInt(this.built(idx.name) + delta), 8));
  }
}

/**
 * Applies RC-Tables calls (the `tablesArgs` encoding) to a MemoryDatastore, as the contract
 * would: a `Send` for `migrate()` and a way to test calls end to end without a node.
 */
export function localContract(store: MemoryDatastore): (fn: string, args: Uint8Array) => Promise<void> {
  return async (fn, args) => {
    const r = new Reader(args);
    const u32 = () => Number(fromLe(r.take(4)));
    const bytes = () => r.take(u32());
    const str = () => fromUtf8(bytes());
    const list = () => Array.from({ length: u32() }, bytes);
    const name = str();
    if (fn === 'createTable') {
      new LocalTable(store, Schema.deserialize(name, bytes()));
      return;
    }
    const t = LocalTable.open(store, name);
    switch (fn) {
      case 'insert':
        return t.insert(decodeRow(t.schema, bytes()));
      case 'update':
        return t.update(decodeRow(t.schema, bytes()));
      case 'upsert':
        return t.upsert(decodeRow(t.schema, bytes()));
      case 'insertMany':
        return list().forEach((b) => t.insert(decodeRow(t.schema, b)));
      case 'updateMany':
        return list().forEach((b) => t.update(decodeRow(t.schema, b)));
      case 'upsertMany':
        return list().forEach((b) => t.upsert(decodeRow(t.schema, b)));
      case 'removeMany':
        return list().forEach((b) => t.delete(decodeValue(t.schema.primaryKey, b)));
      case 'remove':
        return t.delete(decodeValue(t.schema.primaryKey, bytes()));
      case 'addColumn': {
        const cr = new Reader(bytes());
        return t.addColumn(readColumn(cr));
      }
      case 'addIndex': {
        const index = str();
        const columns = str().split(',');
        return t.addIndex({ name: index, columns, desc: r.u8() === 1 });
      }
      case 'dropIndex':
        return t.dropIndex(str());
      case 'buildIndex': {
        const index = str();
        t.buildIndex(index, list());
        return;
      }
      case 'finishIndex':
        return t.finishIndex(str());
      case 'purgeIndex': {
        const index = str();
        t.purgeIndex(index, list());
        return;
      }
      case 'rewriteRows':
        return t.rewriteRows(list());
      default:
        throw new Error(`localContract: unsupported function ${fn}`);
    }
  };
}
