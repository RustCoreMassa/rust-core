// Writes to a MemoryDatastore exactly as the AssemblyScript library writes on chain
// (smart-contract/assembly/lib/tables/table.ts). For tests, demos and trying a schema locally.
import { compareBytes, leBytes, fromLe } from './bytes';
import { RowData, countKey, decodeRow, encodeRow, indexKey, rowKey, schemaKey } from './codec';
import { MemoryDatastore } from './reader';
import { Schema, TableDef } from './schema';

const EMPTY = new Uint8Array(0);

export class LocalTable {
  readonly schema: Schema;

  constructor(
    readonly store: MemoryDatastore,
    def: TableDef | Schema,
  ) {
    this.schema = def instanceof Schema ? def : new Schema(def);
    const key = schemaKey(this.schema.name);
    const data = this.schema.serialize();
    const existing = store.get(key);
    if (existing) {
      if (compareBytes(existing, data) !== 0) throw new Error(`Table ${this.schema.name} exists with another schema`);
    } else {
      store.set(key, data);
      store.set(countKey(this.schema.name), leBytes(0n, 8));
    }
  }

  count(): number {
    return Number(fromLe(this.store.get(countKey(this.schema.name))!));
  }

  insert(row: RowData): void {
    const pk = row[this.schema.primaryKey.name] ?? null;
    const key = rowKey(this.schema, pk);
    if (this.store.has(key)) throw new Error('A row with this primary key already exists');
    this.store.set(key, encodeRow(this.schema, row));
    for (const idx of this.schema.indexes) this.store.set(indexKey(this.schema, idx, row), EMPTY);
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
      if (compareBytes(before, after) === 0) continue;
      this.store.delete(before);
      this.store.set(after, EMPTY);
    }
    this.store.set(key, data);
  }

  upsert(row: RowData): void {
    if (this.store.has(rowKey(this.schema, row[this.schema.primaryKey.name] ?? null))) this.update(row);
    else this.insert(row);
  }

  delete(pk: RowData[string]): void {
    const key = rowKey(this.schema, pk);
    const stored = this.store.get(key);
    if (!stored) throw new Error('No row with this primary key');
    const old = decodeRow(this.schema, stored);
    for (const idx of this.schema.indexes) this.store.delete(indexKey(this.schema, idx, old));
    this.store.delete(key);
    this.addCount(-1);
  }

  private addCount(delta: number): void {
    this.store.set(countKey(this.schema.name), leBytes(BigInt(this.count() + delta), 8));
  }
}
