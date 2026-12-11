// The SDK's entry point: tables of one contract, read straight from the node.
import { fromLe, fromUtf8, startsWith } from './bytes';
import { RowData, Value, countKey, decodeRow, rowKey, schemaKey, schemaPrefix } from './codec';
import { Condition, Op, Order, Page, Plan, countKeys, planQuery, runQuery } from './query';
import { DatastoreReader, MassaPublicApi, MassaReaderOptions, massaReader } from './reader';
import { Schema } from './schema';

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 1000;

export interface TablesOptions {
  /**
   * How long a schema is trusted before it is read again (default 30 s): a dropped index must
   * not be read once its keys are purged, so keep this well under the time between a drop and
   * its purge.
   */
  readonly schemaTtlMs?: number;
}

export class RustCoreTables {
  private schemas = new Map<string, { at: number; schema: Promise<Schema> }>();
  private readonly ttl: number;

  constructor(
    readonly reader: DatastoreReader,
    options: TablesOptions = {},
  ) {
    this.ttl = options.schemaTtlMs ?? 30_000;
  }

  /** Tables of `contract`, read through massa-web3's `PublicAPI`. */
  static fromMassa(
    api: MassaPublicApi,
    contract: string,
    options?: MassaReaderOptions & TablesOptions,
  ): RustCoreTables {
    return new RustCoreTables(massaReader(api, contract, options), options);
  }

  /** Names of every table the contract publishes. */
  async tables(): Promise<string[]> {
    const prefix = schemaPrefix();
    const names: string[] = [];
    let start: Uint8Array | undefined;
    for (;;) {
      const count = this.reader.maxKeysPerCall;
      const keys = await this.reader.listKeys({ prefix, start, startInclusive: false, count });
      for (const k of keys) if (startsWith(k, prefix)) names.push(fromUtf8(k.slice(prefix.length)));
      if (keys.length < count) return names;
      start = keys[keys.length - 1];
    }
  }

  table(name: string): TableRef {
    return new TableRef(this, name);
  }

  /** The table's schema, read once and then cached (`fresh` reads it again, e.g. after a change). */
  schema(name: string, options: { fresh?: boolean } = {}): Promise<Schema> {
    const cached = this.schemas.get(name);
    if (cached && !options.fresh && Date.now() - cached.at < this.ttl) return cached.schema;
    const schema = this.reader.getValues([schemaKey(name)]).then(([v]) => {
      if (!v) throw new Error(`Unknown table ${name}`);
      return Schema.deserialize(name, v);
    });
    schema.catch(() => this.schemas.delete(name));
    this.schemas.set(name, { at: Date.now(), schema });
    return schema;
  }
}

export class TableRef {
  constructor(
    readonly db: RustCoreTables,
    readonly name: string,
  ) {}

  schema(): Promise<Schema> {
    return this.db.schema(this.name);
  }

  /** The row with this primary key, or null. One call. */
  async get(pk: Value): Promise<RowData | null> {
    const schema = await this.schema();
    const [v] = await this.db.reader.getValues([rowKey(schema, pk)]);
    return v ? decodeRow(schema, v) : null;
  }

  /** Rows by primary key, in the order given (null for a missing one). */
  async getMany(pks: readonly Value[]): Promise<(RowData | null)[]> {
    const schema = await this.schema();
    const keys = pks.map((pk) => rowKey(schema, pk));
    const out: (RowData | null)[] = [];
    const step = this.db.reader.maxValuesPerCall;
    for (let i = 0; i < keys.length; i += step) {
      const values = await this.db.reader.getValues(keys.slice(i, i + step));
      for (const v of values) out.push(v ? decodeRow(schema, v) : null);
    }
    return out;
  }

  /** Number of rows. One call. */
  async count(): Promise<number> {
    const [v] = await this.db.reader.getValues([countKey(this.name)]);
    if (!v) throw new Error(`Unknown table ${this.name}`);
    return Number(fromLe(v));
  }

  query(): Query {
    return new Query(this);
  }

  where(column: string, op: Op, value: Value | readonly Value[]): Query {
    return this.query().where(column, op, value);
  }
}

/** An immutable query: each method returns a new one. */
export class Query {
  constructor(
    readonly table: TableRef,
    readonly conditions: readonly Condition[] = [],
    readonly order: Order | null = null,
    readonly pageSize: number = DEFAULT_LIMIT,
    readonly skip: number = 0,
    readonly cursor: string | null = null,
    readonly filters: readonly ((row: RowData) => boolean)[] = [],
  ) {}

  private with(o: Partial<Pick<Query, 'conditions' | 'order' | 'pageSize' | 'skip' | 'cursor' | 'filters'>>): Query {
    return new Query(
      this.table,
      o.conditions ?? this.conditions,
      o.order !== undefined ? o.order : this.order,
      o.pageSize ?? this.pageSize,
      o.skip ?? this.skip,
      o.cursor !== undefined ? o.cursor : this.cursor,
      o.filters ?? this.filters,
    );
  }

  where(column: string, op: Op, value: Value | readonly Value[]): Query {
    return this.with({ conditions: [...this.conditions, { column, op, value }] });
  }

  /** Any test on the row, run in the SDK after reading it (never helps the key range). */
  filter(fn: (row: RowData) => boolean): Query {
    return this.with({ filters: [...this.filters, fn] });
  }

  orderBy(column: string, dir: 'asc' | 'desc' = 'asc'): Query {
    return this.with({ order: { column, dir } });
  }

  limit(n: number): Query {
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw new Error(`limit must be 1 to ${MAX_LIMIT}`);
    return this.with({ pageSize: n });
  }

  /** Skips rows before the first page. Prefer cursors (`after`) for paging. */
  offset(n: number): Query {
    if (!Number.isInteger(n) || n < 0) throw new Error('offset must be 0 or more');
    return this.with({ skip: n });
  }

  /** Continues after a page: pass the `cursor` that page returned. */
  after(cursor: string | null): Query {
    return this.with({ cursor });
  }

  async explain(): Promise<Plan> {
    return planQuery(await this.table.schema(), this.conditions, this.order).plan;
  }

  async run(): Promise<Page> {
    const schema = await this.table.schema();
    return runQuery(this.table.db.reader, schema, this.conditions, this.order, {
      limit: this.pageSize,
      cursor: this.cursor,
      offset: this.skip,
      filters: this.filters,
    });
  }

  /** Every page, one after the other. */
  async *pages(): AsyncGenerator<Page> {
    let q: Query = this;
    for (;;) {
      const page = await q.run();
      yield page;
      if (!page.cursor) return;
      q = q.after(page.cursor).offset(0);
    }
  }

  /** Every matching row. Mind the table's size. */
  async all(): Promise<RowData[]> {
    const rows: RowData[] = [];
    for await (const page of this.limit(MAX_LIMIT).pages()) rows.push(...page.rows);
    return rows;
  }

  /** Number of matching rows: one call without conditions, keys only when the range answers it. */
  async count(): Promise<number> {
    if (this.conditions.length === 0 && this.filters.length === 0) return this.table.count();
    const schema = await this.table.schema();
    const { plan, range } = planQuery(schema, this.conditions, null);
    if (plan.residual.length === 0 && this.filters.length === 0) {
      return countKeys(this.table.db.reader, range);
    }
    let n = 0;
    for await (const page of this.with({ order: null, cursor: null, skip: 0 }).limit(MAX_LIMIT).pages()) {
      n += page.rows.length;
    }
    return n;
  }
}

