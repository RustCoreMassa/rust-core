// The migration tool: brings a table's keys in line with its schema after a change, in batches
// of bulk calls to the contract (docs/TABLES.md, "Changing a table").
//
// - A building index (added to a table with rows): pages through every row key on the node and
//   sends `buildIndex` with up to `batchSize` primary keys per call, then `finishIndex`, which
//   the contract only accepts once every row has its entry. Rows written meanwhile are indexed
//   by their own writes, so the table stays usable throughout.
// - Keys of dropped indexes: listed under the table's index prefix and deleted by `purgeIndex`.
// - With `rewriteRows`: rows written before a column was added get its default stored.
//
// Every call is idempotent, so a migration cut short is resumed by running it again.
import { compareBytes, fromUtf8, startsWith, utf8 } from './bytes';
import { decodeRow, encodeRow, pkPayloadOfRowKey, rowPrefix } from './codec';
import { RustCoreTables } from './client';
import { tablesArgs, MAX_LIST_ITEMS } from './writer';

/**
 * Sends one contract call and resolves once it has been executed, e.g. with massa-web3:
 * `async (fn, args) => { const op = await contract.call(fn, args, { coins }); await op.waitSpeculativeExecution(); }`.
 */
export type Send = (fn: string, args: Uint8Array) => Promise<void>;

export type MigrationStep = 'buildIndex' | 'finishIndex' | 'purgeIndex' | 'rewriteRows';

export type MigrationEvent =
  | { step: 'buildIndex'; index: string; sent: number; total: number }
  | { step: 'finishIndex'; index: string }
  | { step: 'purgeIndex'; index: string; sent: number }
  | { step: 'rewriteRows'; scanned: number; sent: number };

export interface MigrationOptions {
  /** Items per call (default 100, at most 500). Lower it if a call runs out of gas. */
  readonly batchSize?: number;
  /** Also store added columns' defaults in old rows (reads every row). */
  readonly rewriteRows?: boolean;
  /** Only report what would be sent. */
  readonly dryRun?: boolean;
  /** Function names, for a contract that exposes these steps under other names. */
  readonly functions?: Partial<Record<MigrationStep, string>>;
  readonly onProgress?: (event: MigrationEvent) => void;
}

export interface MigrationReport {
  readonly built: Record<string, number>;
  readonly finished: string[];
  readonly purged: Record<string, number>;
  readonly rewritten: number;
  readonly calls: number;
}

export async function migrate(
  db: RustCoreTables,
  table: string,
  send: Send,
  options: MigrationOptions = {},
): Promise<MigrationReport> {
  const batch = options.batchSize ?? 100;
  if (!Number.isInteger(batch) || batch < 1 || batch > MAX_LIST_ITEMS) {
    throw new Error(`batchSize must be 1 to ${MAX_LIST_ITEMS}`);
  }
  const fn = (step: MigrationStep) => options.functions?.[step] ?? step;
  const report = { built: {} as Record<string, number>, finished: [] as string[], purged: {} as Record<string, number>, rewritten: 0, calls: 0 };
  const call = async (step: MigrationStep, args: Uint8Array) => {
    report.calls++;
    if (!options.dryRun) await send(fn(step), args);
  };
  const reader = db.reader;
  const schema = await db.schema(table, { fresh: true });

  // 1. Keys of indexes no longer in the schema.
  const live = new Set(schema.indexes.map((i) => i.name));
  const allIndexes = utf8(`rct:v1:i:${table}:`);
  let start: Uint8Array | undefined;
  for (;;) {
    const keys = await reader.listKeys({ prefix: allIndexes, start, startInclusive: false, count: reader.maxKeysPerCall });
    const stale = new Map<string, Uint8Array[]>();
    for (const k of keys) {
      const rest = k.slice(allIndexes.length);
      const colon = rest.indexOf(58);
      if (colon < 0) continue;
      const name = fromUtf8(rest.slice(0, colon));
      if (live.has(name)) continue;
      if (!stale.has(name)) stale.set(name, []);
      stale.get(name)!.push(k);
    }
    for (const [name, list] of stale) {
      for (let i = 0; i < list.length; i += batch) {
        const part = list.slice(i, i + batch);
        await call('purgeIndex', tablesArgs.purgeIndex(table, name, part));
        report.purged[name] = (report.purged[name] ?? 0) + part.length;
        options.onProgress?.({ step: 'purgeIndex', index: name, sent: report.purged[name] });
      }
    }
    if (keys.length < reader.maxKeysPerCall) break;
    start = keys[keys.length - 1];
  }

  // 2. Building indexes: every primary key, in batches, then open the index.
  const building = schema.indexes.filter((i) => i.building);
  if (building.length > 0) {
    const total = await db.table(table).count();
    for (const idx of building) {
      report.built[idx.name] = 0;
      await eachRowKeyBatch(db, table, batch, async (keys) => {
        await call('buildIndex', tablesArgs.buildIndex(table, idx.name, keys.map((k) => pkPayloadOfRowKey(schema, k))));
        report.built[idx.name] += keys.length;
        options.onProgress?.({ step: 'buildIndex', index: idx.name, sent: report.built[idx.name], total });
      });
      await call('finishIndex', tablesArgs.finishIndex(table, idx.name));
      report.finished.push(idx.name);
      options.onProgress?.({ step: 'finishIndex', index: idx.name });
    }
  }

  // 3. Rows still in an older shape.
  if (options.rewriteRows) {
    let scanned = 0;
    let pending: Uint8Array[] = [];
    const flush = async () => {
      if (pending.length === 0) return;
      await call('rewriteRows', tablesArgs.rewriteRows(table, pending.map((k) => pkPayloadOfRowKey(schema, k))));
      report.rewritten += pending.length;
      pending = [];
      options.onProgress?.({ step: 'rewriteRows', scanned, sent: report.rewritten });
    };
    await eachRowKeyBatch(db, table, reader.maxValuesPerCall, async (keys) => {
      const values = await reader.getValues(keys);
      keys.forEach((k, i) => {
        const v = values[i];
        scanned++;
        if (v && compareBytes(v, encodeRow(schema, decodeRow(schema, v))) !== 0) pending.push(k);
      });
      while (pending.length >= batch) {
        const rest = pending.slice(batch);
        pending = pending.slice(0, batch);
        await flush();
        pending = rest;
      }
    });
    await flush();
  }

  if (!options.dryRun) await db.schema(table, { fresh: true });
  return report;
}

/** Row keys of a table, `size` at a time, in primary-key order. */
async function eachRowKeyBatch(
  db: RustCoreTables,
  table: string,
  size: number,
  fn: (keys: Uint8Array[]) => Promise<void>,
): Promise<void> {
  const reader = db.reader;
  const prefix = rowPrefix(table);
  let start: Uint8Array | undefined;
  let pending: Uint8Array[] = [];
  for (;;) {
    const keys = await reader.listKeys({ prefix, start, startInclusive: false, count: reader.maxKeysPerCall });
    for (const k of keys) {
      if (!startsWith(k, prefix)) continue;
      pending.push(k);
      if (pending.length === size) {
        await fn(pending);
        pending = [];
      }
    }
    if (keys.length < reader.maxKeysPerCall) break;
    start = keys[keys.length - 1];
  }
  if (pending.length) await fn(pending);
}
