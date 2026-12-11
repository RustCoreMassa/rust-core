// Arguments for the generic RC-Tables contract (smart-contract/assembly/contracts/rc-tables.ts),
// in massa-web3's Args encoding (u32 little-endian length, then the bytes). Send them with
// massa-web3, e.g. `new SmartContract(provider, address).call('insert', args, { coins })`.
//
// A contract built on the AssemblyScript library defines its own write functions instead.
import { concat, leBytes, utf8 } from './bytes';
import { RowData, Value, encodeRow, encodeValue, indexKey, rowKey } from './codec';
import { Schema, TableDef } from './schema';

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
};

/**
 * Storage a new row takes (its entry and one per index), in bytes and nanoMAS. Estimate: send a
 * little more, the contract refunds what was not used.
 */
export function estimateInsertStorage(schema: Schema, row: RowData): { bytes: number; nanoMas: bigint } {
  let n = rowKey(schema, row[schema.primaryKey.name] ?? null).length + encodeRow(schema, row).length + ENTRY_BASE_BYTES;
  for (const idx of schema.indexes) n += indexKey(schema, idx, row).length + ENTRY_BASE_BYTES;
  return { bytes: n, nanoMas: BigInt(n) * STORAGE_COST_PER_BYTE };
}
