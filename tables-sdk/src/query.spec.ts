import { beforeAll, describe, expect, test } from 'vitest';
import { RustCoreTables } from './client';
import { RowData, compareValues } from './codec';
import { LocalTable } from './local';
import { Condition, Op, matches } from './query';
import { MemoryDatastore } from './reader';
import { TableDef } from './schema';

// A seeded random generator, so every run sees the same table.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORDERS: TableDef = {
  name: 'orders',
  columns: [
    { name: 'id', type: 'u64' },
    { name: 'owner', type: 'address' },
    { name: 'price', type: 'u64' },
    { name: 'status', type: 'string' },
    { name: 'created', type: 'timestamp' },
    { name: 'delta', type: 'i64' },
    { name: 'tag', type: 'string', nullable: true },
    { name: 'note', type: 'string', nullable: true },
  ],
  primaryKey: 'id',
  indexes: [
    { name: 'by_status_price', columns: ['status', 'price'] },
    { name: 'by_owner', columns: ['owner'] },
    { name: 'by_created_desc', columns: ['created'], desc: true },
    { name: 'by_tag', columns: ['tag'] },
    { name: 'by_delta', columns: ['delta'] },
  ],
};

const STATUSES = ['open', 'filled', 'cancelled', 'canceled_by_admin'];
const OWNERS = Array.from({ length: 40 }, (_, i) => `AU1owner${String(i).padStart(3, '0')}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`);
const TAGS = [null, 'red', 'green', 'blue'];

function makeRows(n: number, seed: number): RowData[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  return Array.from({ length: n }, (_, i) => ({
    id: BigInt(i + 1),
    owner: pick(OWNERS),
    price: BigInt(Math.floor(r() * 10_000)),
    status: pick(STATUSES),
    created: BigInt(1_760_000_000_000 + Math.floor(r() * 86_400_000 * 30)),
    delta: BigInt(Math.floor(r() * 2000) - 1000),
    tag: pick(TAGS),
    note: r() < 0.3 ? `note ${Math.floor(r() * 100)}` : null,
  }));
}

/** The expected answer, computed the slow way. */
function brute(rows: RowData[], conds: Condition[], order?: { column: string; dir: 'asc' | 'desc' }): RowData[] {
  const out = rows.filter((row) => conds.every((c) => matches(row, c)));
  if (order) {
    const s = order.dir === 'asc' ? 1 : -1;
    out.sort((a, b) => s * compareValues(a[order.column], b[order.column]) || compareValues(a.id, b.id));
  }
  return out;
}

const ids = (rows: RowData[]) => rows.map((r) => r.id);

describe('100,000 rows on a simulated node', () => {
  const store = new MemoryDatastore();
  const rows = makeRows(100_000, 42);
  const db = new RustCoreTables(store);
  const orders = db.table('orders');

  beforeAll(() => {
    const t = new LocalTable(store, ORDERS);
    store.load(() => rows.forEach((row) => t.insert(row)));
  });

  test('the table is listed and counted in one call', async () => {
    expect(await db.tables()).toEqual(['orders']);
    store.resetCalls();
    expect(await orders.count()).toBe(100_000);
    expect(store.calls).toEqual({ listKeys: 0, getValues: 1 });
  });

  test('a row by primary key: one call', async () => {
    await orders.schema();
    store.resetCalls();
    expect(await orders.get(12_345n)).toEqual(rows[12_344]);
    expect(await orders.get(999_999n)).toBeNull();
    expect(store.calls.getValues).toBe(2);
    expect(store.calls.listKeys).toBe(0);
  });

  test('filter + sort through an index: a page costs two calls', async () => {
    const q = orders.where('status', '=', 'open').orderBy('price').limit(20);
    const plan = await q.explain();
    expect(plan.index).toBe('by_status_price');
    expect(plan.ordered).toBe(true);
    expect(plan.residual).toEqual([]);
    store.resetCalls();
    const page = await q.run();
    expect(store.calls).toEqual({ listKeys: 1, getValues: 1 });
    const expected = brute(rows, [{ column: 'status', op: '=', value: 'open' }], { column: 'price', dir: 'asc' });
    expect(ids(page.rows)).toEqual(ids(expected.slice(0, 20)));
    expect(page.cursor).not.toBeNull();
  });

  test('cursor paging: next pages cost two calls each, no duplicates, nothing skipped', async () => {
    const expected = brute(rows, [{ column: 'status', op: '=', value: 'filled' }, { column: 'price', op: '<', value: 500n }], {
      column: 'price',
      dir: 'asc',
    });
    let q = orders.where('status', '=', 'filled').where('price', '<', 500n).orderBy('price').limit(100);
    const seen: RowData[] = [];
    let pages = 0;
    for (;;) {
      store.resetCalls();
      const page = await q.run();
      expect(store.calls).toEqual({ listKeys: 1, getValues: 1 });
      seen.push(...page.rows);
      pages++;
      if (!page.cursor) break;
      q = q.after(page.cursor);
    }
    expect(ids(seen)).toEqual(ids(expected));
    expect(pages).toBe(Math.ceil(expected.length / 100) + (expected.length % 100 === 0 ? 1 : 0));
  });

  test('jumping to a page by offset lists the keys before it', async () => {
    const expected = brute(rows, [{ column: 'status', op: '=', value: 'open' }], { column: 'price', dir: 'asc' });
    store.resetCalls();
    const page = await orders.where('status', '=', 'open').orderBy('price').offset(1000).limit(20).run();
    expect(ids(page.rows)).toEqual(ids(expected.slice(1000, 1020)));
    expect(store.calls.listKeys).toBeLessThanOrEqual(3);
  });

  test('a descending index serves "latest first" in two calls', async () => {
    store.resetCalls();
    const page = await orders.query().orderBy('created', 'desc').limit(10).run();
    expect(page.plan.index).toBe('by_created_desc');
    expect(store.calls).toEqual({ listKeys: 1, getValues: 1 });
    expect(ids(page.rows)).toEqual(ids(brute(rows, [], { column: 'created', dir: 'desc' }).slice(0, 10)));
  });

  test('a range on signed integers', async () => {
    const conds: Condition[] = [
      { column: 'delta', op: '>', value: -10n },
      { column: 'delta', op: '<=', value: 5n },
    ];
    const page = await orders.where('delta', '>', -10n).where('delta', '<=', 5n).orderBy('delta').limit(1000).run();
    expect(page.plan.index).toBe('by_delta');
    expect(ids(page.rows)).toEqual(ids(brute(rows, conds, { column: 'delta', dir: 'asc' })));
  });

  test('a text prefix on an indexed column', async () => {
    const conds: Condition[] = [{ column: 'status', op: 'startsWith', value: 'cancel' }];
    const q = orders.where('status', 'startsWith', 'cancel').orderBy('status').limit(1000);
    const plan = await q.explain();
    expect(plan.keyConditions).toHaveLength(1);
    const all = await q.all();
    expect(all.length).toBe(brute(rows, conds).length);
    expect(all.every((r) => String(r.status).startsWith('cancel'))).toBe(true);
  });

  test('two filters on separate indexes: one range, the other checked on the rows', async () => {
    const owner = OWNERS[3];
    const q = orders.where('owner', '=', owner).where('status', '=', 'open').limit(1000);
    const plan = await q.explain();
    expect(plan.keyConditions.length).toBe(1);
    expect(plan.residual.length).toBe(1);
    expect(plan.fullScan).toBe(false);
    const got = await q.all();
    const expected = brute(rows, [
      { column: 'owner', op: '=', value: owner },
      { column: 'status', op: '=', value: 'open' },
    ]);
    expect(new Set(ids(got))).toEqual(new Set(ids(expected)));
  });

  test('an order the index cannot give is sorted in memory, and the plan says so', async () => {
    const q = orders.where('owner', '=', OWNERS[7]).orderBy('price', 'desc').limit(25);
    const plan = await q.explain();
    expect(plan.ordered).toBe(false);
    const expected = brute(rows, [{ column: 'owner', op: '=', value: OWNERS[7] }], { column: 'price', dir: 'desc' });
    let page = await q.run();
    expect(page.rows.map((r) => r.price)).toEqual(expected.slice(0, 25).map((r) => r.price));
    page = await q.after(page.cursor).run();
    expect(page.rows.map((r) => r.price)).toEqual(expected.slice(25, 50).map((r) => r.price));
  });

  test('a filter on a column without index reads the whole table', async () => {
    const q = orders.where('note', '=', 'note 7').limit(1000);
    const plan = await q.explain();
    expect(plan.fullScan).toBe(true);
    store.resetCalls();
    const got = await q.all();
    expect(ids(got)).toEqual(ids(brute(rows, [{ column: 'note', op: '=', value: 'note 7' }])));
    // 100,000 rows: 200 key pages of 500, and every row read.
    expect(store.calls.listKeys).toBeGreaterThanOrEqual(200);
  });

  test('null in an indexed column', async () => {
    const got = await orders.where('tag', '=', null).limit(1000).all();
    const plan = await orders.where('tag', '=', null).explain();
    expect(plan.index).toBe('by_tag');
    expect(new Set(ids(got))).toEqual(new Set(ids(brute(rows, [{ column: 'tag', op: '=', value: null }]))));
  });

  test('counting a filter lists keys only', async () => {
    store.resetCalls();
    const n = await orders.where('status', '=', 'open').count();
    expect(n).toBe(brute(rows, [{ column: 'status', op: '=', value: 'open' }]).length);
    expect(store.calls.getValues).toBe(0);
  });

  test('a cursor from another kind of query is refused', async () => {
    const page = await orders.where('status', '=', 'open').orderBy('price').limit(5).run();
    await expect(orders.where('owner', '=', OWNERS[1]).orderBy('price').after(page.cursor).run()).rejects.toThrow(
      /another query/,
    );
  });
});

describe('random queries agree with a brute-force answer', () => {
  const store = new MemoryDatastore(37, 11); // small pages to cross page boundaries often
  const rows = makeRows(3000, 7);
  const db = new RustCoreTables(store);
  const t = new LocalTable(store, ORDERS);
  store.load(() => rows.forEach((row) => t.insert(row)));
  const r = rng(99);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];

  function randomCondition(): Condition {
    const kind = Math.floor(r() * 7);
    const ops: Op[] = ['=', '<', '<=', '>', '>=', '!='];
    switch (kind) {
      case 0:
        return { column: 'status', op: '=', value: pick(STATUSES) };
      case 1:
        return { column: 'price', op: pick(ops), value: BigInt(Math.floor(r() * 10_000)) };
      case 2:
        return { column: 'owner', op: '=', value: pick(OWNERS) };
      case 3:
        return { column: 'delta', op: pick(ops), value: BigInt(Math.floor(r() * 2000) - 1000) };
      case 4:
        return { column: 'tag', op: '=', value: pick(TAGS) };
      case 5:
        return { column: 'status', op: 'startsWith', value: pick(['can', 'o', 'fil', 'x']) };
      default:
        return { column: 'created', op: pick(ops), value: 1_760_000_000_000n + BigInt(Math.floor(r() * 86_400_000 * 30)) };
    }
  }

  test('300 queries, every page walked', async () => {
    for (let i = 0; i < 300; i++) {
      const conds = Array.from({ length: 1 + Math.floor(r() * 3) }, randomCondition);
      const orderCol = pick(['price', 'created', 'delta', 'id', null]);
      const order = orderCol ? { column: orderCol, dir: pick(['asc', 'desc'] as const) } : undefined;
      let q = db.table('orders').query().limit(1 + Math.floor(r() * 60));
      for (const c of conds) q = q.where(c.column, c.op, c.value);
      if (order) q = q.orderBy(order.column, order.dir);
      const got = await q.all();
      const expected = brute(rows, conds, order);
      const label = JSON.stringify({ conds, order }, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
      expect(new Set(ids(got)), label).toEqual(new Set(ids(expected)));
      expect(got.length, label).toBe(expected.length);
      if (order) {
        expect(got.map((x) => x[order.column]), label).toEqual(expected.map((x) => x[order.column]));
      }
    }
  });
});

describe('writes are reflected at once', () => {
  test('update moves a row in its indexes, delete removes it', async () => {
    const store = new MemoryDatastore();
    const t = new LocalTable(store, ORDERS);
    const db = new RustCoreTables(store);
    for (const row of makeRows(50, 3)) t.insert(row);
    const first = (await db.table('orders').where('status', '=', 'open').orderBy('price').limit(1).run()).rows[0];
    t.update({ ...first, status: 'filled' });
    const after = await db.table('orders').where('status', '=', 'open').limit(1000).all();
    expect(after.find((x) => x.id === first.id)).toBeUndefined();
    t.delete(first.id);
    expect(await db.table('orders').get(first.id)).toBeNull();
    expect(await db.table('orders').count()).toBe(49);
    expect((await db.table('orders').where('status', '=', 'filled').limit(1000).all()).some((x) => x.id === first.id)).toBe(
      false,
    );
  });
});
