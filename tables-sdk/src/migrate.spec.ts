import { describe, expect, test } from 'vitest';
import { RustCoreTables } from './client';
import { RowData, withDefault } from './codec';
import { LocalTable, localContract } from './local';
import { MigrationEvent, migrate } from './migrate';
import { MemoryDatastore } from './reader';
import { Schema, TableDef } from './schema';
import { tablesArgs } from './writer';
import { bulkDelete, bulkInsert, bulkUpdate } from './bulk';

const PLAYERS: TableDef = {
  name: 'players',
  columns: [
    { name: 'id', type: 'u32' },
    { name: 'team', type: 'string' },
    { name: 'points', type: 'u64' },
  ],
  primaryKey: 'id',
  indexes: [{ name: 'by_team', columns: ['team', 'points'] }],
};

const TEAMS = ['red', 'green', 'blue'];

function rows(n: number, from = 1): RowData[] {
  return Array.from({ length: n }, (_, i) => ({
    id: from + i,
    team: TEAMS[(from + i) % 3],
    points: BigInt(((from + i) * 7919) % 10_000),
  }));
}

/** A table of `n` rows created through contract calls, read with no schema cache. */
async function setup(n: number) {
  const store = new MemoryDatastore();
  const send = localContract(store);
  const db = new RustCoreTables(store, { schemaTtlMs: 0 });
  await send('createTable', tablesArgs.createTable(PLAYERS));
  const schema = new Schema(PLAYERS);
  store.load(() => {
    const t = LocalTable.open(store, 'players');
    for (const r of rows(n)) t.insert(r);
  });
  return { store, send, db, schema };
}

describe('ALTER TABLE', () => {
  test('a new column: existing rows read its default at once, new rows store their value', async () => {
    const { send, db } = await setup(1000);
    await send('addColumn', tablesArgs.addColumn('players', withDefault({ name: 'level', type: 'u32' }, 1)));
    const players = db.table('players');
    expect((await players.get(10))!.level).toBe(1);
    const schema = await players.schema();
    expect(schema.revision).toBe(1);
    await send('insert', tablesArgs.insert(schema, { id: 5000, team: 'red', points: 1n, level: 9 }));
    expect((await players.get(5000))!.level).toBe(9);
    // A new column can be filtered at once (on the rows read).
    expect(await players.where('level', '=', 9).count()).toBe(1);
  });

  test('a new column must be nullable or have a default', async () => {
    const { send } = await setup(10);
    await expect(send('addColumn', tablesArgs.addColumn('players', { name: 'x', type: 'u8' }))).rejects.toThrow(/default/);
  });

  test('rewriteRows stores the default in old rows; a second run has nothing to do', async () => {
    const { send, db, store } = await setup(700);
    await send('addColumn', tablesArgs.addColumn('players', withDefault({ name: 'level', type: 'u32' }, 1)));
    const first = await migrate(db, 'players', send, { rewriteRows: true, batchSize: 250 });
    expect(first.rewritten).toBe(700);
    expect(first.calls).toBe(3);
    const raw = store.get(new TextEncoder().encode('rct:v1:r:players:\x00\x00\x00\x07'))!;
    expect(raw.length).toBeGreaterThan(0);
    const second = await migrate(db, 'players', send, { rewriteRows: true });
    expect(second.rewritten).toBe(0);
    expect(second.calls).toBe(0);
  });
});

describe('a new index, built by the migration tool', () => {
  test('building: queries ignore it; after the migration they use it, with the same answers', async () => {
    const { send, db } = await setup(20_000);
    await send('addColumn', tablesArgs.addColumn('players', withDefault({ name: 'level', type: 'u32' }, 1)));
    await send('addIndex', tablesArgs.addIndex('players', 'by_points', ['points'], true));
    const players = db.table('players');
    const q = players.query().orderBy('points', 'desc').limit(10);
    expect((await q.explain()).index).toBeUndefined();
    const before = await q.run();

    // Writes during the build maintain the index already.
    const schema = await players.schema();
    await send('insert', tablesArgs.insert(schema, { id: 30_000, team: 'red', points: 99_999n, level: 2 }));
    await send('remove', tablesArgs.remove(schema, 5));

    const events: MigrationEvent[] = [];
    const report = await migrate(db, 'players', send, { batchSize: 500, onProgress: (e) => events.push(e) });
    expect(report.built.by_points).toBe(20_000);
    expect(report.finished).toEqual(['by_points']);
    expect(report.calls).toBe(40 + 1);
    expect(events.at(-1)).toEqual({ step: 'finishIndex', index: 'by_points' });

    const plan = await q.explain();
    expect(plan.index).toBe('by_points');
    expect(plan.ordered).toBe(true);
    const after = await q.run();
    expect(after.rows[0].id).toBe(30_000);
    expect(after.rows.slice(1).map((r) => r.points)).toEqual(before.rows.slice(0, 9).map((r) => r.points));
  });

  test('an index on an empty table is ready at once', async () => {
    const { send, db } = await setup(0);
    await send('addIndex', tablesArgs.addIndex('players', 'by_points', ['points']));
    expect((await db.table('players').schema()).index('by_points').building).toBe(false);
    expect((await migrate(db, 'players', send)).calls).toBe(0);
  });

  test('a migration cut short is resumed by running it again', async () => {
    const { send, db } = await setup(3000);
    await send('addIndex', tablesArgs.addIndex('players', 'by_points', ['points']));
    let calls = 0;
    const flaky = async (fn: string, args: Uint8Array) => {
      if (++calls === 4) throw new Error('node unreachable');
      await send(fn, args);
    };
    await expect(migrate(db, 'players', flaky, { batchSize: 500 })).rejects.toThrow(/unreachable/);
    expect((await db.table('players').schema()).index('by_points').building).toBe(true);
    const report = await migrate(db, 'players', send, { batchSize: 500 });
    expect(report.finished).toEqual(['by_points']);
    expect(await db.table('players').where('points', '>=', 0n).count()).toBe(3000);
  });

  test('finishing before every row is covered is refused by the contract', async () => {
    const { send } = await setup(10);
    await send('addIndex', tablesArgs.addIndex('players', 'by_points', ['points']));
    await expect(send('finishIndex', tablesArgs.finishIndex('players', 'by_points'))).rejects.toThrow(/covers 0 of 10/);
  });

  test('dry run: counts the calls, changes nothing', async () => {
    const { send, db } = await setup(1200);
    await send('addIndex', tablesArgs.addIndex('players', 'by_points', ['points']));
    const report = await migrate(db, 'players', send, { batchSize: 100, dryRun: true });
    expect(report.calls).toBe(12 + 1);
    expect((await db.table('players').schema()).index('by_points').building).toBe(true);
  });
});

describe('dropping an index', () => {
  test('readers stop using it at once; the migration purges its keys; the name can be reused', async () => {
    const { send, db, store } = await setup(1500);
    const prefix = new TextEncoder().encode('rct:v1:i:players:by_team:');
    expect(store.keysWithPrefix(prefix).length).toBe(1500);
    await send('dropIndex', tablesArgs.dropIndex('players', 'by_team'));
    expect((await db.table('players').where('team', '=', 'red').explain()).fullScan).toBe(true);
    await expect(send('addIndex', tablesArgs.addIndex('players', 'by_team', ['team']))).rejects.toThrow(/Purge/);
    const report = await migrate(db, 'players', send, { batchSize: 400 });
    expect(report.purged.by_team).toBe(1500);
    expect(store.keysWithPrefix(prefix).length).toBe(0);
    await send('addIndex', tablesArgs.addIndex('players', 'by_team', ['team']));
    await migrate(db, 'players', send, { batchSize: 500 });
    const red = await db.table('players').where('team', '=', 'red').limit(1000).all();
    expect(red.length).toBe(500);
  });
});

describe('bulk updates, sent as batches of contract calls', () => {
  test('import, update a filtered set, then delete it', async () => {
    const store = new MemoryDatastore();
    const send = localContract(store);
    const db = new RustCoreTables(store, { schemaTtlMs: 0 });
    await send('createTable', tablesArgs.createTable(PLAYERS));
    const players = db.table('players');

    const imported = await bulkInsert(players, rows(1200), send, { batchSize: 500 });
    expect(imported.calls).toBe(3);
    expect(await players.count()).toBe(1200);

    // The change moves every row out of the range being read: none skipped, none twice.
    const moved = await bulkUpdate(players.where('team', '=', 'red'), (r) => ({ ...r, team: 'gold' }), send, {
      batchSize: 150,
    });
    expect(moved).toEqual({ matched: 400, changed: 400, calls: 3 });
    expect(await players.where('team', '=', 'red').count()).toBe(0);
    expect(await players.where('team', '=', 'gold').count()).toBe(400);

    // Rows the change leaves as they are are not sent.
    const none = await bulkUpdate(players.where('team', '=', 'gold'), (r) => r, send);
    expect(none.calls).toBe(0);

    const dry = await bulkDelete(players.where('team', '=', 'gold'), send, { dryRun: true, batchSize: 100 });
    expect(dry.calls).toBe(4);
    expect(await players.count()).toBe(1200);
    await bulkDelete(players.where('team', '=', 'gold'), send, { batchSize: 100 });
    expect(await players.count()).toBe(800);
  });

  test('a new column filled from the existing data, in batches', async () => {
    const { send, db } = await setup(900);
    await send('addColumn', tablesArgs.addColumn('players', withDefault({ name: 'rank', type: 'u8' }, 0)));
    await send('addIndex', tablesArgs.addIndex('players', 'by_rank', ['rank', 'points'], true));
    await migrate(db, 'players', send, { batchSize: 500 });
    const players = db.table('players');
    const report = await bulkUpdate(
      players.query(),
      (r) => ({ ...r, rank: (r.points as bigint) >= 5000n ? 1 : 0 }),
      send,
      { batchSize: 200 },
    );
    expect(report.matched).toBe(900);
    const top = await players.where('rank', '=', 1).orderBy('points', 'desc').limit(5).run();
    expect(top.plan.index).toBe('by_rank');
    expect(top.rows.every((r) => (r.points as bigint) >= 5000n)).toBe(true);
    expect(await players.where('rank', '=', 1).count()).toBe(report.changed);
  });

  test('a failing batch is refused, and the primary key cannot change', async () => {
    const { send, db } = await setup(10);
    const players = db.table('players');
    const schema = await players.schema();
    await expect(send('insertMany', tablesArgs.insertMany(schema, [rows(1, 100)[0], rows(1, 5)[0]]))).rejects.toThrow();
    await expect(bulkUpdate(players.query(), (r) => ({ ...r, id: 999 }), send)).rejects.toThrow(/primary key/);
  });
});
