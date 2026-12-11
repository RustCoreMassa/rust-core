import { Args, bytesToString } from '@massalabs/as-types';
import {
  Address,
  Storage,
  changeCallStack,
  mockAdminContext,
  mockBalance,
  mockTransferredCoins,
  resetStorage,
  setDeployContext,
} from '@massalabs/massa-as-sdk';
import {
  insertMany,
  updateMany,
  upsertMany,
  removeMany,
  addColumn,
  addIndex,
  buildIndex,
  dropIndex,
  finishIndex,
  purgeIndex,
  rewriteRows,
  addWriter,
  constructor,
  createTable,
  insert,
  remove,
  removeWriter,
  templateInfo,
  transferTable,
  update,
  upsert,
} from '../contracts/rc-tables';
import { Column, Index, Row, Table, Val, encodeRow, indexPrefix, serializeColumn, startsWith } from '../lib/tables';

// The contract address the vm-mock runs as.
const CONTRACT = 'AS12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1eT';
const ALICE = 'AU12UBnqTHDQALpocVBnkPNy7y5CndUJQTLutaVDDFgMJcq5kQiKq';
const BOB = 'AU12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1e8';
const MAS: u64 = 1_000_000_000;

function scores(): Table {
  return Table.define(
    'scores',
    [Column.address('player'), Column.u64('points'), Column.string('team', true)],
    'player',
    [Index.on('by_points', ['points'], true), Index.on('by_team', ['team', 'points'])],
  );
}

function score(player: string, points: u64, team: string): Row {
  return new Row().address(new Address(player)).u64(points).string(team);
}

function callAs(user: string, sent: u64 = 0): void {
  mockBalance(CONTRACT, 1_000 * MAS);
  mockBalance(user, 100 * MAS);
  changeCallStack(user + ' , ' + CONTRACT);
  mockTransferredCoins(sent);
}

function deploy(): void {
  resetStorage();
  setDeployContext(ALICE);
  constructor([]);
  mockAdminContext(false);
}

function create(): void {
  callAs(ALICE, MAS);
  createTable(new Args().add('scores').add(scores().schema.serialize()).serialize());
}

function rowArgs(row: Row): StaticArray<u8> {
  return new Args().add('scores').add(encodeRow(scores().schema, row)).serialize();
}

beforeEach(() => {
  deploy();
});

describe('rc-tables', () => {
  test('template info', () => {
    expect(bytesToString(templateInfo([]))).toBe('RC-Tables 1.0.0');
  });

  test('create a table, then write and read it with the library', () => {
    create();
    insert(rowArgs(score(BOB, 10, 'red')));
    insert(rowArgs(score(ALICE, 30, 'blue')));
    const t = Table.open('scores');
    expect(t.count()).toBe(2);
    const top = t.findBy('by_points', [], 1);
    expect(top[0].getAddress(0).toString()).toBe(ALICE);
    update(rowArgs(score(BOB, 50, 'red')));
    expect(t.findBy('by_points', [], 1)[0].getAddress(0).toString()).toBe(BOB);
    upsert(rowArgs(score(BOB, 5, 'red')));
    expect(t.get(Val.address(new Address(BOB)))!.getU64(1)).toBe(5);
    remove(new Args().add('scores').add(Val.address(new Address(BOB))).serialize());
    expect(t.count()).toBe(1);
  });

  test('the table name is taken once', () => {
    create();
    expect(() => {
      create();
    }).toThrow();
  });

  test('a schema that does not decode is refused', () => {
    expect(() => {
      callAs(ALICE, MAS);
      const bad: StaticArray<u8> = [1, 1, 2, 105, 100, 5, 0, 7, 0];
      createTable(new Args().add('bad').add(bad).serialize());
    }).toThrow();
  });

  test('only the owner and writers may write', () => {
    create();
    expect(() => {
      callAs(BOB, MAS);
      insert(rowArgs(score(BOB, 10, 'red')));
    }).toThrow();
    callAs(ALICE);
    addWriter(new Args().add('scores').add(BOB).serialize());
    callAs(BOB, MAS);
    insert(rowArgs(score(BOB, 10, 'red')));
    expect(Table.open('scores').count()).toBe(1);
    callAs(ALICE);
    removeWriter(new Args().add('scores').add(BOB).serialize());
    expect(() => {
      callAs(BOB, MAS);
      insert(rowArgs(score(ALICE, 10, 'red')));
    }).toThrow();
  });

  test('writers cannot manage the table', () => {
    create();
    callAs(ALICE);
    addWriter(new Args().add('scores').add(BOB).serialize());
    expect(() => {
      callAs(BOB);
      addWriter(new Args().add('scores').add(BOB).serialize());
    }).toThrow();
    expect(() => {
      callAs(BOB);
      transferTable(new Args().add('scores').add(BOB).serialize());
    }).toThrow();
  });

  test('transfer gives the table to a new owner', () => {
    create();
    callAs(ALICE);
    transferTable(new Args().add('scores').add(BOB).serialize());
    callAs(BOB, MAS);
    insert(rowArgs(score(BOB, 1, 'red')));
    expect(() => {
      callAs(ALICE, MAS);
      insert(rowArgs(score(ALICE, 1, 'red')));
    }).toThrow();
  });

  test('a malformed row is refused', () => {
    create();
    expect(() => {
      callAs(ALICE, MAS);
      const bad: StaticArray<u8> = [1, 2, 3];
      insert(new Args().add('scores').add(bad).serialize());
    }).toThrow();
  });

  test('the owner key holds the creator', () => {
    create();
    expect(Storage.has('rct:v1:o:scores')).toBe(true);
    expect(Storage.get('rct:v1:o:scores')).toBe(ALICE);
  });
});

function list(items: StaticArray<u8>[]): Args {
  const a = new Args().add(u32(items.length));
  for (let i = 0; i < items.length; i++) a.add(items[i]);
  return a;
}

function listArgs(head: Args, items: StaticArray<u8>[]): StaticArray<u8> {
  const tail = list(items).serialize();
  const h = head.serialize();
  const out = new StaticArray<u8>(h.length + tail.length);
  for (let i = 0; i < h.length; i++) out[i] = h[i];
  for (let i = 0; i < tail.length; i++) out[h.length + i] = tail[i];
  return out;
}

function pk(player: string): StaticArray<u8> {
  return Val.address(new Address(player));
}

describe('rc-tables alter and migrations', () => {
  test('add a column, add an index, build it in batches, open it', () => {
    create();
    insert(rowArgs(score(BOB, 10, 'red')));
    insert(rowArgs(score(ALICE, 30, 'blue')));
    const out: u8[] = [];
    serializeColumn(out, Column.u32('level').withDefault(Val.u32(1)));
    callAs(ALICE, MAS);
    addColumn(new Args().add('scores').add(StaticArray.fromArray<u8>(out)).serialize());
    expect(Table.open('scores').get(pk(BOB))!.getU32(3)).toBe(1);

    addIndex(new Args().add('scores').add('by_level').add('level,points').add(false).serialize());
    expect(Table.open('scores').schema.indexes[2].building).toBe(true);
    buildIndex(listArgs(new Args().add('scores').add('by_level'), [pk(BOB)]));
    expect(() => {
      callAs(ALICE, MAS);
      finishIndex(new Args().add('scores').add('by_level').serialize());
    }).toThrow();
    callAs(ALICE, MAS);
    buildIndex(listArgs(new Args().add('scores').add('by_level'), [pk(ALICE), pk(BOB)]));
    finishIndex(new Args().add('scores').add('by_level').serialize());
    const rows = Table.open('scores').findBy('by_level', [Val.u32(1)]);
    expect(rows.length).toBe(2);
    expect(rows[0].getU64(1)).toBe(10);

    rewriteRows(listArgs(new Args().add('scores'), [pk(BOB)]));
    expect(Table.open('scores').get(pk(BOB))!.getU32(3)).toBe(1);
  });

  test('drop an index and purge its keys', () => {
    create();
    insert(rowArgs(score(BOB, 10, 'red')));
    dropIndex(new Args().add('scores').add('by_team').serialize());
    const prefix = indexPrefix('scores', 'by_team');
    const all = Storage.getKeys(prefix);
    const keys: StaticArray<u8>[] = [];
    for (let i = 0; i < all.length; i++) if (startsWith(all[i], prefix)) keys.push(all[i]);
    expect(keys.length).toBe(1);
    purgeIndex(listArgs(new Args().add('scores').add('by_team'), keys));
    expect(Storage.has(keys[0])).toBe(false);
  });

  test('only the owner changes a table', () => {
    create();
    callAs(ALICE);
    addWriter(new Args().add('scores').add(BOB).serialize());
    expect(() => {
      callAs(BOB, MAS);
      addIndex(new Args().add('scores').add('x').add('points').add(false).serialize());
    }).toThrow();
    expect(() => {
      callAs(BOB, MAS);
      dropIndex(new Args().add('scores').add('by_team').serialize());
    }).toThrow();
  });
});

describe('rc-tables batches', () => {
  test('insertMany, updateMany, upsertMany, removeMany', () => {
    create();
    const sch = scores().schema;
    insertMany(listArgs(new Args().add('scores'), [encodeRow(sch, score(BOB, 1, 'red')), encodeRow(sch, score(ALICE, 2, 'red'))]));
    expect(Table.open('scores').count()).toBe(2);
    updateMany(listArgs(new Args().add('scores'), [encodeRow(sch, score(BOB, 5, 'blue'))]));
    expect(Table.open('scores').findBy('by_team', [Val.string('blue')]).length).toBe(1);
    upsertMany(listArgs(new Args().add('scores'), [encodeRow(sch, score(ALICE, 9, 'blue'))]));
    expect(Table.open('scores').findBy('by_team', [Val.string('blue')]).length).toBe(2);
    removeMany(listArgs(new Args().add('scores'), [pk(BOB), pk(ALICE)]));
    expect(Table.open('scores').count()).toBe(0);
  });

  test('a batch is all or nothing', () => {
    expect(() => {
      create();
      const sch = scores().schema;
      insertMany(listArgs(new Args().add('scores'), [encodeRow(sch, score(BOB, 1, 'red')), encodeRow(sch, score(BOB, 2, 'red'))]));
    }).toThrow();
  });
});
