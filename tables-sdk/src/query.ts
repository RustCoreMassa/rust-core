// Query planning and execution over a table's keys (docs/TABLES.md, "Queries").
//
// A query picks one access path, either the rows themselves (sorted by primary key) or a
// secondary index (sorted by its columns, then the primary key), and turns as many conditions as
// it can into one key range: equalities on the leading columns, then one range or prefix on the
// next column. The node lists that range in order, 500 keys per call, so a page costs two calls
// (keys, then rows) whatever the table's size. Conditions the path cannot use are checked on the
// rows read (residual filter); an order the path cannot give is sorted in memory after reading
// every match, which the plan flags.
import { compareBytes, concat, fromHex, invert, prefixEnd, toHex, utf8 } from './bytes';
import {
  RowData,
  Value,
  compareValues,
  decodeRow,
  encodeValue,
  indexPart,
  keyPart,
  rowKeyOfIndexKey,
  rowPrefix,
  indexPrefix,
} from './codec';
import { DatastoreReader } from './reader';
import { Column, Index, Schema } from './schema';

export type Op = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'startsWith' | 'in';

export interface Condition {
  readonly column: string;
  readonly op: Op;
  readonly value: Value | readonly Value[];
}

export interface Order {
  readonly column: string;
  readonly dir: 'asc' | 'desc';
}

export interface Plan {
  /** `primary` reads rows in primary-key order; `index` reads through `index`. */
  readonly access: 'primary' | 'index';
  readonly index?: string;
  /** Conditions answered by the key range. */
  readonly keyConditions: readonly Condition[];
  /** Conditions checked on each row read. */
  readonly residual: readonly Condition[];
  /** True when rows come out of the node already in the requested order (pages are cheap). */
  readonly ordered: boolean;
  /** True when the query reads every row of the table. */
  readonly fullScan: boolean;
  /** One line for humans, e.g. `index by_status_price: status = open, price ≥ 10; ordered`. */
  readonly summary: string;
  /** The key range, hex. */
  readonly range: { prefix: string; start?: string; startInclusive?: boolean; end?: string; endInclusive?: boolean };
}

export interface Page {
  readonly rows: RowData[];
  /** Pass to `after()` for the next page; null when there is none. */
  readonly cursor: string | null;
  readonly plan: Plan;
}

interface Range {
  prefix: Uint8Array;
  start?: Uint8Array;
  startInclusive?: boolean;
  end?: Uint8Array;
  endInclusive?: boolean;
}

interface Path {
  readonly index: Index | null;
  readonly columns: readonly Column[];
  readonly desc: boolean;
  readonly prefix: Uint8Array;
}

interface Candidate {
  path: Path;
  range: Range;
  used: Condition[];
  ordered: boolean;
  score: number;
}

const RANGE_OPS = new Set<Op>(['<', '<=', '>', '>=']);

export function planQuery(schema: Schema, conditions: readonly Condition[], order: Order | null): {
  plan: Plan;
  path: Path;
  range: Range;
} {
  for (const c of conditions) schema.column(c.column);
  if (order) schema.column(order.column);
  const paths: Path[] = [
    { index: null, columns: [schema.primaryKey], desc: false, prefix: rowPrefix(schema.name) },
    // A building index lacks entries of older rows: never read from it.
    ...schema.indexes.filter((index) => !index.building).map((index) => ({
      index,
      columns: index.columns,
      desc: index.desc,
      prefix: indexPrefix(schema.name, index.name),
    })),
  ];
  let best: Candidate | null = null;
  for (const path of paths) {
    const cand = evaluate(schema, path, conditions, order);
    if (!best || cand.score > best.score) best = cand;
  }
  const c = best!;
  const residual = conditions.filter((x) => !c.used.includes(x));
  const fullScan = c.used.length === 0;
  const access = c.path.index ? 'index' : 'primary';
  const name = c.path.index ? `index ${c.path.index.name}` : 'primary key';
  const used = c.used.map(describe).join(', ');
  const summary =
    `${name}${used ? `: ${used}` : ''}` +
    (residual.length ? `; then filter ${residual.map(describe).join(', ')}` : '') +
    (c.ordered ? '; ordered' : order ? `; sorted in memory by ${order.column} ${order.dir}` : '') +
    (fullScan ? '; reads the whole table' : '');
  const plan: Plan = {
    access,
    index: c.path.index?.name,
    keyConditions: c.used,
    residual,
    ordered: c.ordered,
    fullScan,
    summary,
    range: {
      prefix: toHex(c.range.prefix),
      start: c.range.start && toHex(c.range.start),
      startInclusive: c.range.start ? c.range.startInclusive : undefined,
      end: c.range.end && toHex(c.range.end),
      endInclusive: c.range.end ? c.range.endInclusive : undefined,
    },
  };
  return { plan, path: c.path, range: c.range };
}

function describe(c: Condition): string {
  const v = Array.isArray(c.value) ? `(${c.value.map(String).join(', ')})` : String(c.value);
  return `${c.column} ${c.op} ${v}`;
}

function part(path: Path, col: Column, value: Value): Uint8Array {
  if (!path.index) return keyPart(col.type, encodeValue(col, value));
  return indexPart(col.type, value === null ? null : encodeValue(col, value), path.desc);
}

function evaluate(schema: Schema, path: Path, conds: readonly Condition[], order: Order | null): Candidate {
  const used: Condition[] = [];
  let p = path.prefix;
  let j = 0;
  for (; j < path.columns.length; j++) {
    const col = path.columns[j];
    const eq = conds.find(
      (c) => c.column === col.name && c.op === '=' && !Array.isArray(c.value) && (c.value !== null || !!path.index),
    );
    if (!eq) break;
    p = concat(p, part(path, col, eq.value as Value));
    used.push(eq);
  }
  const eqCount = used.length;
  const range: Range = { prefix: p };
  const next = j < path.columns.length ? path.columns[j] : null;
  let rangeUsed = false;
  if (next) {
    const sw = conds.find(
      (c) =>
        c.column === next.name &&
        c.op === 'startsWith' &&
        typeof c.value === 'string' &&
        (next.type === 'string' || next.type === 'address'),
    );
    if (sw) {
      const bytes = utf8(sw.value as string);
      const raw = path.index ? concat(Uint8Array.of(1), bytes) : bytes;
      range.prefix = concat(p, path.desc ? invert(raw) : raw);
      used.push(sw);
      rangeUsed = true;
    } else {
      const bounds = conds.filter(
        (c) => c.column === next.name && RANGE_OPS.has(c.op) && c.value !== null && !Array.isArray(c.value),
      );
      if (bounds.length) {
        // Nulls never match a range: stay inside the values' mark.
        if (path.index) range.prefix = concat(p, Uint8Array.of(path.desc ? 0xfe : 0x01));
        for (const b of bounds) {
          const k = concat(p, part(path, next, b.value as Value));
          const after = prefixEnd(k) ?? undefined;
          // Ascending keys: '>=' starts at k, '>' after every key under k; '<' ends before k,
          // '<=' after every key under k. A descending index flips lower and upper.
          const lower = path.desc ? b.op === '<' || b.op === '<=' : b.op === '>' || b.op === '>=';
          const inclusiveOp = b.op === '>=' || b.op === '<=';
          if (lower) {
            const start = inclusiveOp ? k : after;
            if (start && (!range.start || compareBytes(start, range.start) > 0)) {
              range.start = start;
              range.startInclusive = true;
            }
          } else {
            const end = inclusiveOp ? after : k;
            if (end && (!range.end || compareBytes(end, range.end) < 0)) {
              range.end = end;
              range.endInclusive = false;
            }
          }
          used.push(b);
        }
        rangeUsed = true;
      }
    }
  }
  const pk = schema.primaryKey;
  const ordered =
    !order ||
    used.some((u) => u.op === '=' && u.column === order.column) ||
    (next !== null && order.column === next.name && (order.dir === 'desc') === path.desc) ||
    (next === null && order.column === pk.name && order.dir === 'asc');
  const score = eqCount * 10 + (rangeUsed ? 5 : 0) + (ordered && order ? 3 : 0) + (path.index ? 0 : 0.5);
  return { path, range, used, ordered, score };
}

export function matches(row: RowData, c: Condition): boolean {
  const v = row[c.column] ?? null;
  switch (c.op) {
    case '=':
      return compareValues(v, c.value as Value) === 0 && (v === null) === (c.value === null);
    case '!=':
      return !((v === null) === (c.value === null) && compareValues(v, c.value as Value) === 0);
    case '<':
      return v !== null && compareValues(v, c.value as Value) < 0;
    case '<=':
      return v !== null && compareValues(v, c.value as Value) <= 0;
    case '>':
      return v !== null && compareValues(v, c.value as Value) > 0;
    case '>=':
      return v !== null && compareValues(v, c.value as Value) >= 0;
    case 'startsWith':
      return typeof v === 'string' && v.startsWith(c.value as string);
    case 'in':
      return (c.value as readonly Value[]).some((x) => compareValues(v, x) === 0 && (v === null) === (x === null));
  }
}

export interface RunOptions {
  readonly limit: number;
  readonly cursor: string | null;
  readonly offset: number;
  readonly filters: readonly ((row: RowData) => boolean)[];
}

/** Runs a planned query: one page of rows. */
export async function runQuery(
  reader: DatastoreReader,
  schema: Schema,
  conditions: readonly Condition[],
  order: Order | null,
  opts: RunOptions,
): Promise<Page> {
  const { plan, path, range } = planQuery(schema, conditions, order);
  const keep = (row: RowData) =>
    plan.residual.every((c) => matches(row, c)) && opts.filters.every((f) => f(row));

  if (plan.ordered) {
    let start = range.start;
    let startInclusive = range.startInclusive;
    let skip = opts.offset;
    if (opts.cursor) {
      if (!opts.cursor.startsWith('k:')) throw new Error('This cursor belongs to another query');
      start = fromHex(opts.cursor.slice(2));
      startInclusive = false;
      skip = 0;
    }
    const rows: RowData[] = [];
    let last: Uint8Array | null = null;
    const noFilter = plan.residual.length === 0 && opts.filters.length === 0;
    for (;;) {
      // Without a filter every key is a row: ask for exactly what is missing, plus one to know
      // whether another page exists.
      const want = noFilter ? opts.limit - rows.length + skip + 1 : reader.maxKeysPerCall;
      const count = Math.min(want, reader.maxKeysPerCall);
      const keys = await reader.listKeys({ ...range, start, startInclusive, count });
      const rowKeys = keys.map((k) => (path.index ? rowKeyOfIndexKey(schema, path.index, k) : k));
      const values = await readValues(reader, rowKeys);
      for (let i = 0; i < keys.length; i++) {
        const v = values[i];
        if (!v) continue; // removed between the two reads
        const row = decodeRow(schema, v);
        if (!keep(row)) {
          last = keys[i];
          continue;
        }
        if (skip > 0) {
          skip--;
          last = keys[i];
          continue;
        }
        if (rows.length === opts.limit) return { rows, cursor: `k:${toHex(last!)}`, plan };
        rows.push(row);
        last = keys[i];
      }
      if (keys.length < count) return { rows, cursor: null, plan };
      start = keys[keys.length - 1];
      startInclusive = false;
    }
  }

  // Not in index order: read every match, sort, then page by offset.
  let offset = opts.offset;
  if (opts.cursor) {
    if (!opts.cursor.startsWith('o:')) throw new Error('This cursor belongs to another query');
    offset = Number(opts.cursor.slice(2));
  }
  const all: RowData[] = [];
  let start = range.start;
  let startInclusive = range.startInclusive;
  for (;;) {
    const count = reader.maxKeysPerCall;
    const keys = await reader.listKeys({ ...range, start, startInclusive, count });
    const rowKeys = keys.map((k) => (path.index ? rowKeyOfIndexKey(schema, path.index, k) : k));
    const values = await readValues(reader, rowKeys);
    for (const v of values) {
      if (!v) continue;
      const row = decodeRow(schema, v);
      if (keep(row)) all.push(row);
    }
    if (keys.length < count) break;
    start = keys[keys.length - 1];
    startInclusive = false;
  }
  const o = order!;
  const sign = o.dir === 'asc' ? 1 : -1;
  all.sort((a, b) => sign * compareValues(a[o.column] ?? null, b[o.column] ?? null));
  const rows = all.slice(offset, offset + opts.limit);
  const end = offset + rows.length;
  return { rows, cursor: end < all.length ? `o:${end}` : null, plan };
}

/** Number of keys in the planned range, without reading rows (no residual allowed). */
export async function countKeys(reader: DatastoreReader, range: Range): Promise<number> {
  let n = 0;
  let start = range.start;
  let startInclusive = range.startInclusive;
  for (;;) {
    const count = reader.maxKeysPerCall;
    const keys = await reader.listKeys({ ...range, start, startInclusive, count });
    n += keys.length;
    if (keys.length < count) return n;
    start = keys[keys.length - 1];
    startInclusive = false;
  }
}

async function readValues(reader: DatastoreReader, keys: Uint8Array[]): Promise<(Uint8Array | null)[]> {
  const out: (Uint8Array | null)[] = [];
  for (let i = 0; i < keys.length; i += reader.maxValuesPerCall) {
    out.push(...(await reader.getValues(keys.slice(i, i + reader.maxValuesPerCall))));
  }
  return out;
}
