// Bulk changes to rows, sent as batches of contract calls (insertMany, updateMany, removeMany)
// and started by hand, from a script or `npm run tables` in smart-contract/ (docs/TABLES.md,
// "Bulk updates").
//
// A bulk update first lists the primary keys the query matches, then, batch by batch, reads those
// rows again, applies the change and sends the rows that changed. Listing first means the change
// itself (which may move rows inside the index the query reads) cannot make the tool skip or
// repeat a row. Each batch is one transaction: all of its rows or none.
import { RowData, Value, encodeRow } from './codec';
import { compareBytes } from './bytes';
import { Query } from './client';
import { Send } from './migrate';
import { MAX_LIST_ITEMS, tablesArgs } from './writer';

export interface BulkOptions {
  /** Rows per call (default 100, at most 500). Lower it if a call runs out of gas. */
  readonly batchSize?: number;
  /** Only report what would be sent. */
  readonly dryRun?: boolean;
  /** Function names, for a contract exposing these batches under other names. */
  readonly functions?: Partial<Record<'insertMany' | 'updateMany' | 'removeMany', string>>;
  readonly onProgress?: (event: { matched: number; sent: number; calls: number }) => void;
}

export interface BulkReport {
  readonly matched: number;
  readonly changed: number;
  readonly calls: number;
}

function batchSizeOf(options: BulkOptions): number {
  const n = options.batchSize ?? 100;
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIST_ITEMS) throw new Error(`batchSize must be 1 to ${MAX_LIST_ITEMS}`);
  return n;
}

async function matchingKeys(query: Query): Promise<Value[]> {
  const schema = await query.table.schema();
  const pk = schema.primaryKey.name;
  const out: Value[] = [];
  for await (const page of query.limit(1000).pages()) for (const row of page.rows) out.push(row[pk]);
  return out;
}

/**
 * Applies `change` to every row the query matches. `change` returns the new row (same primary
 * key), or null to leave the row as it is; rows it returns unchanged are not sent.
 */
export async function bulkUpdate(
  query: Query,
  change: (row: RowData) => RowData | null,
  send: Send,
  options: BulkOptions = {},
): Promise<BulkReport> {
  const size = batchSizeOf(options);
  const table = query.table;
  const schema = await table.schema();
  const pkName = schema.primaryKey.name;
  const pks = await matchingKeys(query);
  let changed = 0;
  let calls = 0;
  let pending: RowData[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    calls++;
    if (!options.dryRun) await send(options.functions?.updateMany ?? 'updateMany', tablesArgs.updateMany(schema, pending));
    changed += pending.length;
    pending = [];
    options.onProgress?.({ matched: pks.length, sent: changed, calls });
  };
  for (let i = 0; i < pks.length; i += size) {
    const rows = await table.getMany(pks.slice(i, i + size));
    for (const row of rows) {
      if (!row) continue; // deleted meanwhile
      const next = change({ ...row });
      if (!next) continue;
      if (next[pkName] !== row[pkName]) throw new Error('A bulk update cannot change the primary key');
      if (compareBytes(encodeRow(schema, next), encodeRow(schema, row)) === 0) continue;
      pending.push(next);
      if (pending.length === size) await flush();
    }
  }
  await flush();
  return { matched: pks.length, changed, calls };
}

/** Deletes every row the query matches. */
export async function bulkDelete(query: Query, send: Send, options: BulkOptions = {}): Promise<BulkReport> {
  const size = batchSizeOf(options);
  const schema = await query.table.schema();
  const pks = await matchingKeys(query);
  let calls = 0;
  for (let i = 0; i < pks.length; i += size) {
    calls++;
    if (!options.dryRun) await send(options.functions?.removeMany ?? 'removeMany', tablesArgs.removeMany(schema, pks.slice(i, i + size)));
    options.onProgress?.({ matched: pks.length, sent: Math.min(i + size, pks.length), calls });
  }
  return { matched: pks.length, changed: pks.length, calls };
}

/** Inserts rows in batches (an import). */
export async function bulkInsert(
  table: Query['table'],
  rows: readonly RowData[],
  send: Send,
  options: BulkOptions = {},
): Promise<BulkReport> {
  const size = batchSizeOf(options);
  const schema = await table.schema();
  let calls = 0;
  for (let i = 0; i < rows.length; i += size) {
    calls++;
    if (!options.dryRun) await send(options.functions?.insertMany ?? 'insertMany', tablesArgs.insertMany(schema, rows.slice(i, i + size)));
    options.onProgress?.({ matched: rows.length, sent: Math.min(i + size, rows.length), calls });
  }
  return { matched: rows.length, changed: rows.length, calls };
}
