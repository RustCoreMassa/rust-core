// Arguments for the generic RC-Tables contract (smart-contract/assembly/contracts/rc-tables.ts),
// in massa-web3's Args encoding (u32 little-endian length, then the bytes). Send them with
// massa-web3, e.g. `new SmartContract(provider, address).call('insert', args, { coins })`.
//
// A contract built on the AssemblyScript library defines its own write functions instead.
import { concat, leBytes, utf8 } from './bytes';
import { RowData, Value, encodeRow, encodeValue, indexKey, rowKey } from './codec';
import { ColumnDef, Schema, TableDef, serializeColumn } from './schema';

/** Ledger cost of storage: 0.0001 MAS per byte, in nanoMAS. */
export const STORAGE_COST_PER_BYTE = 100_000n;
/** Base size the ledger counts for each datastore entry. */
export const ENTRY_BASE_BYTES = 4;

function str(s: string): Uint8Array {
  const b = utf8(s);
  return concat(leBytes(BigInt(b.length), 4), b);
}

function bytes(b: Uint8Array): Uint8Array {
  return concat(leBytes(BigInt(b.length), 4), b);
}

const schemaOf = (def: TableDef | Schema): Schema => (def instanceof Schema ? def : new Schema(def));

export const tablesArgs = {
  createTable(def: TableDef | Schema): Uint8Array {
    const s = schemaOf(def);
    return concat(str(s.name), bytes(s.serialize()));
  },
  insert(schema: Schema, row: RowData): Uint8Array {
    return concat(str(schema.name), bytes(encodeRow(schema, row)));
  },
  update(schema: Schema, row: RowData): Uint8Array {
    return concat(str(schema.name), bytes(encodeRow(schema, row)));
  },
  upsert(schema: Schema, row: RowData): Uint8Array {
    return concat(str(schema.name), bytes(encodeRow(schema, row)));
  },
  insertMany(schema: Schema, rows: readonly RowData[]): Uint8Array {
    return concat(str(schema.name), list(rows.map((r) => encodeRow(schema, r))));
  },
  updateMany(schema: Schema, rows: readonly RowData[]): Uint8Array {
    return concat(str(schema.name), list(rows.map((r) => encodeRow(schema, r))));
  },
  upsertMany(schema: Schema, rows: readonly RowData[]): Uint8Array {
    return concat(str(schema.name), list(rows.map((r) => encodeRow(schema, r))));
  },
  removeMany(schema: Schema, pks: readonly Value[]): Uint8Array {
    return concat(str(schema.name), list(pks.map((pk) => encodeValue(schema.primaryKey, pk))));
  },
  remove(schema: Schema, pk: Value): Uint8Array {
    return concat(str(schema.name), bytes(encodeValue(schema.primaryKey, pk)));
  },
  addWriter(table: string, writer: string): Uint8Array {
    return concat(str(table), str(writer));
  },
  removeWriter(table: string, writer: string): Uint8Array {
    return concat(str(table), str(writer));
  },
  transferTable(table: string, newOwner: string): Uint8Array {
    return concat(str(table), str(newOwner));
  },
  /** A column with `nullable: true` or a default (`withDefault`). */
  addColumn(table: string, column: ColumnDef): Uint8Array {
    return concat(str(table), bytes(serializeColumn(column)));
  },
  addIndex(table: string, index: string, columns: readonly string[], desc = false): Uint8Array {
    return concat(str(table), str(index), str(columns.join(',')), Uint8Array.of(desc ? 1 : 0));
  },
  dropIndex(table: string, index: string): Uint8Array {
    return concat(str(table), str(index));
  },
  /** Primary keys in row encoding (`pkPayloadOfRowKey`, or `encodeValue(schema.primaryKey, v)`). */
  buildIndex(table: string, index: string, pks: readonly Uint8Array[]): Uint8Array {
    return concat(str(table), str(index), list(pks));
  },
  finishIndex(table: string, index: string): Uint8Array {
    return concat(str(table), str(index));
  },
  purgeIndex(table: string, index: string, keys: readonly Uint8Array[]): Uint8Array {
    return concat(str(table), str(index), list(keys));
  },
  rewriteRows(table: string, pks: readonly Uint8Array[]): Uint8Array {
    return concat(str(table), list(pks));
  },
};

/** At most this many items in one list argument (the contract's limit). */
export const MAX_LIST_ITEMS = 500;

function list(items: readonly Uint8Array[]): Uint8Array {
  if (items.length > MAX_LIST_ITEMS) throw new Error(`At most ${MAX_LIST_ITEMS} items per call`);
  return concat(leBytes(BigInt(items.length), 4), ...items.map(bytes));
}

/**
 * Storage a new row takes (its entry and one per index), in bytes and nanoMAS. Estimate: send a
 * little more, the contract refunds what was not used.
 */
export function estimateInsertStorage(schema: Schema, row: RowData): { bytes: number; nanoMas: bigint } {
  let n = rowKey(schema, row[schema.primaryKey.name] ?? null).length + encodeRow(schema, row).length + ENTRY_BASE_BYTES;
  for (const idx of schema.indexes) n += indexKey(schema, idx, row).length + ENTRY_BASE_BYTES;
  return { bytes: n, nanoMas: BigInt(n) * STORAGE_COST_PER_BYTE };
}
