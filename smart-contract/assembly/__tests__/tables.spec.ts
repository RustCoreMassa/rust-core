import { Storage, Address, resetStorage, setDeployContext } from '@massalabs/massa-as-sdk';
import { u256 } from 'as-bignum/assembly';
import {
  Column,
  Index,
  Row,
  Schema,
  T_I32,
  T_I64,
  T_STRING,
  T_U64,
  Table,
  Val,
  compareBytes,
  countKey,
  encodeRow,
  indexPart,
  keyPart,
  rowPrefix,
  schemaKey,
  startsWith,
  buildCountKey,
} from '../lib/tables';

// The same vectors are checked by the TypeScript SDK (tables-sdk/src/codec.spec.ts): both sides
// must agree byte for byte on the format.
const SCHEMA_HEX =
  '010000050269640500056f776e65720a000570726963650800067374617475730900046e6f7465090100020f62795f7374617475735f7072696365000203020d62795f70726963655f64657363010102';
const ROW_HEX =
  '010700000000000000330000004155313242715a45513673427968524c79457566305962516d634632507344646b4e4e4731616b424a753958636a5a413165388813000000000000000000000000000000000000000000000000000000000000040000006f70656e00';
const IDX_STATUS_PRICE_HEX =
  '7263743a76313a693a6f72646572733a62795f7374617475735f70726963653a016f70656e000100000000000000000000000000000000000000000000000000000000000013880000000000000007';
const IDX_PRICE_DESC_HEX =
  '7263743a76313a693a6f72646572733a62795f70726963655f646573633afeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffec770000000000000007';
const ROW_KEY_HEX = '7263743a76313a723a6f72646572733a0000000000000007';

const ALICE = 'AU12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1e8';
const BOB = 'AU12UBnqTHDQALpocVBnkPNy7y5CndUJQTLutaVDDFgMJcq5kQiKq';
const CONTRACT = 'AS12BqZEQ6sByhRLyEuf0YbQmcF2PsDdkNNG1akBJu9XcjZA1eT';

function hex(b: StaticArray<u8>): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

function orders(): Table {
  return Table.define(
    'orders',
    [
      Column.u64('id'),
      Column.address('owner'),
      Column.u256('price'),
      Column.string('status'),
      Column.string('note', true),
    ],
    'id',
    [Index.on('by_status_price', ['status', 'price']), Index.on('by_price_desc', ['price'], true)],
  );
}

function order(id: u64, owner: string, price: u64, status: string): Row {
  return new Row()
    .u64(id)
    .address(new Address(owner))
    .u256(u256.fromU64(price))
    .string(status)
    .null();
}

/** Every key of the contract under a prefix, as the node lists them: sorted. */
function keysUnder(prefix: StaticArray<u8>): StaticArray<u8>[] {
  const all = Storage.getKeys(prefix);
  const out: StaticArray<u8>[] = [];
  for (let i = 0; i < all.length; i++) if (startsWith(all[i], prefix)) out.push(all[i]);
  out.sort((a, b) => compareBytes(a, b));
  return out;
}

function indexKeys(index: string): StaticArray<u8>[] {
  return keysUnder(Val.string('rct:v1:i:orders:' + index + ':'));
}

beforeEach(() => {
  resetStorage();
  setDeployContext(CONTRACT);
});

describe('format', () => {
  test('schema bytes', () => {
    expect(hex(orders().schema.serialize())).toBe(SCHEMA_HEX);
  });

  test('schema round trip', () => {
    const s = Schema.deserialize('orders', orders().schema.serialize());
    expect(s.columns.length).toBe(5);
    expect(s.pk).toBe(0);
    expect(s.columns[4].nullable).toBe(true);
    expect(s.indexes[1].desc).toBe(true);
    expect(hex(s.serialize())).toBe(SCHEMA_HEX);
  });

  test('schema bytes after changes (same vector as the SDK)', () => {
    const idx = Index.on('by_level', ['level']);
    const s = new Schema('t', [Column.u64('id'), Column.u32('level').withDefault(Val.u32(1))], 'id', [idx]);
    s.indexes[0].building = true;
    s.revision = 3;
    expect(hex(s.serialize())).toBe('010300020269640500056c6576656c0402040000000100000000010862795f6c6576656c020101');
    const back = Schema.deserialize('t', s.serialize());
    expect(back.revision).toBe(3);
    expect(back.indexes[0].building).toBe(true);
  });

  test('row bytes', () => {
    expect(hex(encodeRow(orders().schema, order(7, ALICE, 5000, 'open')))).toBe(ROW_HEX);
  });

  test('stored keys', () => {
    const t = orders();
    t.install();
    t.insert(order(7, ALICE, 5000, 'open'));
    expect(hex(indexKeys('by_status_price')[0])).toBe(IDX_STATUS_PRICE_HEX);
    expect(hex(indexKeys('by_price_desc')[0])).toBe(IDX_PRICE_DESC_HEX);
    expect(hex(keysUnder(rowPrefix('orders'))[0])).toBe(ROW_KEY_HEX);
  });

  test('integers keep their order in keys', () => {
    expect(hex(keyPart(T_U64, Val.u64(1)))).toBe('0000000000000001');
    expect(hex(keyPart(T_I64, Val.i64(-1)))).toBe('7fffffffffffffff');
    expect(hex(keyPart(T_I64, Val.i64(1)))).toBe('8000000000000001');
    expect(hex(keyPart(T_I32, Val.i32(-2)))).toBe('7ffffffe');
    expect(compareBytes(keyPart(T_I64, Val.i64(-5)), keyPart(T_I64, Val.i64(3)))).toBeLessThan(0);
  });

  test('strings keep their order and stay prefix-free', () => {
    const ab = keyPart(T_STRING, Val.string('ab'));
    const abc = keyPart(T_STRING, Val.string('abc'));
    expect(hex(ab)).toBe('616200');
    expect(compareBytes(ab, abc)).toBeLessThan(0);
    expect(startsWith(abc, ab)).toBe(false);
  });

  test('descending parts reverse the order, nulls first ascending', () => {
    const one = indexPart(T_U64, Val.u64(1), true);
    const two = indexPart(T_U64, Val.u64(2), true);
    expect(compareBytes(two, one)).toBeLessThan(0);
    expect(hex(indexPart(T_U64, null, false))).toBe('00');
    expect(compareBytes(indexPart(T_U64, null, false), indexPart(T_U64, Val.u64(0), false))).toBeLessThan(0);
  });
});

describe('table', () => {
  test('install publishes the schema and a zero count', () => {
    orders().install();
    expect(Storage.has(schemaKey('orders'))).toBe(true);
    expect(Table.open('orders').count()).toBe(0);
    expect(Table.exists('orders')).toBe(true);
  });

  test('insert, get, count', () => {
    const t = orders();
    t.install();
    t.insert(order(1, ALICE, 10, 'open'));
    t.insert(order(2, BOB, 20, 'open'));
    expect(t.count()).toBe(2);
    const r = t.get(Val.u64(2))!;
    expect(r.getAddress(t.col('owner')).toString()).toBe(BOB);
    expect(r.getU256(t.col('price'))).toBe(u256.fromU64(20));
    expect(r.getString(t.col('status'))).toBe('open');
    expect(r.isNull(t.col('note'))).toBe(true);
    expect(t.get(Val.u64(3))).toBeNull();
    expect(indexKeys('by_status_price').length).toBe(2);
  });

  test('update rewrites only changed index entries', () => {
    const t = orders();
    t.install();
    t.insert(order(1, ALICE, 10, 'open'));
    const priceKey = hex(indexKeys('by_price_desc')[0]);
    t.update(order(1, ALICE, 10, 'filled'));
    expect(hex(indexKeys('by_price_desc')[0])).toBe(priceKey);
    expect(t.findBy('by_status_price', [Val.string('open')]).length).toBe(0);
    expect(t.findBy('by_status_price', [Val.string('filled')]).length).toBe(1);
    expect(indexKeys('by_status_price').length).toBe(1);
    expect(t.count()).toBe(1);
  });

  test('upsert inserts then updates', () => {
    const t = orders();
    t.install();
    t.upsert(order(1, ALICE, 10, 'open'));
    t.upsert(order(1, ALICE, 15, 'open'));
    expect(t.count()).toBe(1);
    expect(t.get(Val.u64(1))!.getU256(2)).toBe(u256.fromU64(15));
  });

  test('delete removes the row and its index entries', () => {
    const t = orders();
    t.install();
    t.insert(order(1, ALICE, 10, 'open'));
    t.insert(order(2, BOB, 20, 'open'));
    t.delete(Val.u64(1));
    expect(t.count()).toBe(1);
    expect(t.has(Val.u64(1))).toBe(false);
    expect(indexKeys('by_status_price').length).toBe(1);
    expect(indexKeys('by_price_desc').length).toBe(1);
  });

  test('findBy follows index order, descending too', () => {
    const t = orders();
    t.install();
    t.insert(order(1, ALICE, 30, 'open'));
    t.insert(order(2, ALICE, 10, 'open'));
    t.insert(order(3, BOB, 20, 'closed'));
    t.insert(order(4, BOB, 20, 'open'));
    const open = t.findBy('by_status_price', [Val.string('open')]);
    expect(open.length).toBe(3);
    expect(open[0].getU64(0)).toBe(2);
    expect(open[1].getU64(0)).toBe(4);
    expect(open[2].getU64(0)).toBe(1);
    const desc = t.findBy('by_price_desc', [], 2);
    expect(desc.length).toBe(2);
    expect(desc[0].getU64(0)).toBe(1);
    expect(desc[1].getU64(0)).toBe(3);
  });

  test('nullable indexed column', () => {
    const t = Table.define(
      'notes',
      [Column.u32('id'), Column.string('tag', true)],
      'id',
      [Index.on('by_tag', ['tag'])],
    );
    t.install();
    t.insert(new Row().u32(1).null());
    t.insert(new Row().u32(2).string('x'));
    const nulls: Array<StaticArray<u8> | null> = [null];
    expect(t.findBy('by_tag', nulls).length).toBe(1);
    expect(t.findBy('by_tag', [Val.string('x')])[0].getU32(0)).toBe(2);
  });

  test('count key is a u64', () => {
    const t = orders();
    t.install();
    t.insert(order(1, ALICE, 10, 'open'));
    expect(hex(Storage.get(countKey('orders')))).toBe('0100000000000000');
  });
});

describe('refusals', () => {
  test('duplicate primary key', () => {
    expect(() => {
      const t = orders();
      t.install();
      t.insert(order(1, ALICE, 10, 'open'));
      t.insert(order(1, BOB, 10, 'open'));
    }).toThrow();
  });

  test('null in a non-nullable column', () => {
    expect(() => {
      const t = orders();
      t.install();
      t.insert(new Row().u64(1).null().u256(u256.One).string('open').null());
    }).toThrow();
  });

  test('wrong number of values', () => {
    expect(() => {
      const t = orders();
      t.install();
      t.insert(new Row().u64(1));
    }).toThrow();
  });

  test('a table installed twice', () => {
    expect(() => {
      orders().install();
      orders().install();
    }).toThrow();
  });

  test('bad names and keys', () => {
    expect(() => {
      Table.define('Orders', [Column.u64('id')], 'id');
    }).toThrow();
    expect(() => {
      Table.define('t', [Column.u64('id')], 'missing');
    }).toThrow();
    expect(() => {
      Table.define('t', [Column.bytes('id')], 'id');
    }).toThrow();
    expect(() => {
      Table.define('t', [Column.u64('id'), Column.bytes('b')], 'id', [Index.on('x', ['b'])]);
    }).toThrow();
  });

  test('string with a zero byte in a key', () => {
    expect(() => {
      keyPart(T_STRING, [97, 0, 98]);
    }).toThrow();
  });

  test('update or delete of a missing row', () => {
    expect(() => {
      const t = orders();
      t.install();
      t.update(order(9, ALICE, 1, 'open'));
    }).toThrow();
    expect(() => {
      const t = orders();
      t.install();
      t.delete(Val.u64(9));
    }).toThrow();
  });
});

function seeded(): Table {
  const t = orders();
  t.install();
  t.insert(order(1, ALICE, 30, 'open'));
  t.insert(order(2, BOB, 10, 'open'));
  t.insert(order(3, BOB, 20, 'closed'));
  return t;
}

describe('alter', () => {
  test('a new column with a default: old rows read it at once', () => {
    const t = seeded();
    t.addColumn(Column.u64('level').withDefault(Val.u64(1)));
    const again = Table.open('orders');
    expect(again.schema.revision).toBe(1);
    expect(again.get(Val.u64(2))!.getU64(again.col('level'))).toBe(1);
    again.insert(order(4, ALICE, 5, 'open').u64(7));
    expect(again.get(Val.u64(4))!.getU64(5)).toBe(7);
  });

  test('a new nullable column reads null on old rows', () => {
    const t = seeded();
    t.addColumn(Column.string('memo', true));
    expect(Table.open('orders').get(Val.u64(1))!.isNull(5)).toBe(true);
  });

  test('a new column needs a default or null', () => {
    expect(() => {
      const t = seeded();
      t.addColumn(Column.u64('level'));
    }).toThrow();
  });

  test('rewriteRows stores the default in the row', () => {
    const t = seeded();
    const key = concatKey(1);
    const before = Storage.get(key).length;
    t.addColumn(Column.u64('level').withDefault(Val.u64(1)));
    t.rewriteRows([Val.u64(1), Val.u64(99)]);
    expect(Storage.get(key).length).toBe(before + 8);
    expect(Table.open('orders').get(Val.u64(1))!.getU64(5)).toBe(1);
  });

  test('an index added to an empty table is ready at once', () => {
    const t = orders();
    t.install();
    t.addIndex(Index.on('by_owner', ['owner']));
    expect(Table.open('orders').schema.indexes[2].building).toBe(false);
  });

  test('an index added to a table with rows is built in batches, then opened', () => {
    const t = seeded();
    t.addIndex(Index.on('by_owner', ['owner']));
    const live = Table.open('orders');
    expect(live.schema.indexes[2].building).toBe(true);
    // Writes during the build maintain it already.
    live.insert(order(4, ALICE, 1, 'open'));
    live.update(order(3, BOB, 25, 'closed'));
    expect(Storage.get(buildCountKey('orders', 'by_owner'))).toStrictEqual(Val.u64(2));
    expect(() => {
      Table.open('orders').finishIndex('by_owner');
    }).toThrow();
    expect(() => {
      Table.open('orders').findBy('by_owner', [Val.address(new Address(BOB))]);
    }).toThrow();
    // The migration tool sends every primary key, in batches; done ones are skipped.
    expect(live.buildIndex('by_owner', [Val.u64(1), Val.u64(2)])).toBe(4);
    expect(live.buildIndex('by_owner', [Val.u64(3), Val.u64(4), Val.u64(50)])).toBe(4);
    live.finishIndex('by_owner');
    const done = Table.open('orders');
    expect(done.schema.indexes[2].building).toBe(false);
    expect(Storage.has(buildCountKey('orders', 'by_owner'))).toBe(false);
    const bob = done.findBy('by_owner', [Val.address(new Address(BOB))]);
    expect(bob.length).toBe(2);
    expect(bob[0].getU64(0)).toBe(2);
    expect(bob[1].getU64(0)).toBe(3);
  });

  test('deleting during a build keeps the counter right', () => {
    const t = seeded();
    t.addIndex(Index.on('by_owner', ['owner']));
    const live = Table.open('orders');
    live.buildIndex('by_owner', [Val.u64(1)]);
    live.delete(Val.u64(1)); // had its entry
    live.delete(Val.u64(2)); // had none
    live.buildIndex('by_owner', [Val.u64(3)]);
    live.finishIndex('by_owner');
    expect(Table.open('orders').findBy('by_owner', []).length).toBe(1);
  });

  test('an index on an added column uses its default for old rows', () => {
    const t = seeded();
    t.addColumn(Column.u64('level').withDefault(Val.u64(1)));
    t.addIndex(Index.on('by_level', ['level']));
    t.buildIndex('by_level', [Val.u64(1), Val.u64(2), Val.u64(3)]);
    t.finishIndex('by_level');
    expect(Table.open('orders').findBy('by_level', [Val.u64(1)]).length).toBe(3);
  });

  test('drop an index, then purge its keys', () => {
    const t = seeded();
    const keys = indexKeys('by_status_price');
    expect(keys.length).toBe(3);
    expect(() => {
      Table.open('orders').purgeIndex('by_status_price', indexKeys('by_status_price'));
    }).toThrow();
    t.dropIndex('by_status_price');
    expect(Table.open('orders').schema.indexes.length).toBe(1);
    expect(() => {
      Table.open('orders').addIndex(Index.on('by_status_price', ['status']));
    }).toThrow();
    expect(t.purgeIndex('by_status_price', keys)).toBe(3);
    expect(indexKeys('by_status_price').length).toBe(0);
    t.addIndex(Index.on('by_status_price', ['status']));
    expect(Table.open('orders').schema.indexes[1].building).toBe(true);
  });

  test('purge refuses keys of another index', () => {
    expect(() => {
      const t = seeded();
      t.dropIndex('by_status_price');
      t.purgeIndex('by_status_price', indexKeys('by_price_desc'));
    }).toThrow();
  });
});

function concatKey(id: u64): StaticArray<u8> {
  return keysUnder(rowPrefix('orders'))[i32(id) - 1];
}
