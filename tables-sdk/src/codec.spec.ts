import { describe, expect, test } from 'vitest';
import { compareBytes, startsWith, toHex } from './bytes';
import { decodeRow, encodeRow, indexKey, indexPart, keyPart, rowKey, rowKeyOfIndexKey, encodeValue, withDefault } from './codec';
import { Schema } from './schema';
import { tablesArgs } from './writer';

// Same vectors as smart-contract/assembly/__tests__/tables.spec.ts: the SDK and the contract
// library must agree byte for byte.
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

const orders = new Schema({
  name: 'orders',
  columns: [
    { name: 'id', type: 'u64' },
    { name: 'owner', type: 'address' },
    { name: 'price', type: 'u256' },
    { name: 'status', type: 'string' },
    { name: 'note', type: 'string', nullable: true },
  ],
  primaryKey: 'id',
  indexes: [
    { name: 'by_status_price', columns: ['status', 'price'] },
    { name: 'by_price_desc', columns: ['price'], desc: true },
  ],
});

const row = { id: 7n, owner: ALICE, price: 5000n, status: 'open', note: null };

describe('format shared with the contract library', () => {
  test('schema', () => {
    expect(toHex(orders.serialize())).toBe(SCHEMA_HEX);
    const back = Schema.deserialize('orders', orders.serialize());
    expect(toHex(back.serialize())).toBe(SCHEMA_HEX);
    expect(back.indexes[1].desc).toBe(true);
  });

  test('schema after changes: revision, a default, a building index', () => {
    const changed = new Schema({
      name: 't',
      columns: [{ name: 'id', type: 'u64' }, withDefault({ name: 'level', type: 'u32' }, 1)],
      primaryKey: 'id',
      indexes: [{ name: 'by_level', columns: ['level'], building: true }],
      revision: 3,
    });
    expect(toHex(changed.serialize())).toBe('010300020269640500056c6576656c0402040000000100000000010862795f6c6576656c020101');
    const back = Schema.deserialize('t', changed.serialize());
    expect(back.revision).toBe(3);
    expect(back.indexes[0].building).toBe(true);
    expect(toHex(back.column('level').defaultBytes!)).toBe('01000000');
  });

  test('a row written before a column was added reads its default', () => {
    const v1 = new Schema({ name: 't', columns: [{ name: 'id', type: 'u64' }], primaryKey: 'id' });
    const v2 = new Schema({
      name: 't',
      columns: [{ name: 'id', type: 'u64' }, withDefault({ name: 'level', type: 'u32' }, 1), { name: 'memo', type: 'string', nullable: true }],
      primaryKey: 'id',
    });
    expect(decodeRow(v2, encodeRow(v1, { id: 5n }))).toEqual({ id: 5n, level: 1, memo: null });
  });

  test('row', () => {
    expect(toHex(encodeRow(orders, row))).toBe(ROW_HEX);
    expect(decodeRow(orders, encodeRow(orders, row))).toEqual(row);
  });

  test('keys', () => {
    expect(toHex(rowKey(orders, 7n))).toBe(ROW_KEY_HEX);
    expect(toHex(indexKey(orders, orders.index('by_status_price'), row))).toBe(IDX_STATUS_PRICE_HEX);
    expect(toHex(indexKey(orders, orders.index('by_price_desc'), row))).toBe(IDX_PRICE_DESC_HEX);
  });

  test('an index key points back at its row', () => {
    for (const idx of orders.indexes) {
      expect(toHex(rowKeyOfIndexKey(orders, idx, indexKey(orders, idx, row)))).toBe(ROW_KEY_HEX);
    }
    const withNote = { ...row, note: 'x' };
    const notes = new Schema({
      ...orders.def,
      indexes: [{ name: 'by_note', columns: ['note', 'status'], desc: true }],
    });
    for (const r of [row, withNote]) {
      expect(toHex(rowKeyOfIndexKey(notes, notes.indexes[0], indexKey(notes, notes.indexes[0], r)))).toBe(ROW_KEY_HEX);
    }
  });
});

describe('key order is value order', () => {
  const sortedBy = (type: 'i64' | 'u64' | 'string' | 'i32', values: (bigint | number | string)[], desc = false) => {
    const col = { name: 'c', type, nullable: false, position: 0 } as const;
    const parts = values.map((v) => ({ v, k: indexPart(type, encodeValue(col, v), desc) }));
    parts.sort((a, b) => compareBytes(a.k, b.k));
    return parts.map((p) => p.v);
  };

  test('signed integers', () => {
    expect(sortedBy('i64', [5n, -3n, 0n, -(1n << 63n), (1n << 63n) - 1n, -1n])).toEqual([
      -(1n << 63n), -3n, -1n, 0n, 5n, (1n << 63n) - 1n,
    ]);
    expect(sortedBy('i32', [2, -2, 0])).toEqual([-2, 0, 2]);
  });

  test('descending', () => {
    expect(sortedBy('u64', [1n, 300n, 2n], true)).toEqual([300n, 2n, 1n]);
    expect(sortedBy('string', ['ab', 'b', 'abc', 'a'], true)).toEqual(['b', 'abc', 'ab', 'a']);
  });

  test('strings, prefix-free', () => {
    expect(sortedBy('string', ['b', 'ab', 'abc', 'a', ''])).toEqual(['', 'a', 'ab', 'abc', 'b']);
    expect(startsWith(keyPart('string', new TextEncoder().encode('abc')), keyPart('string', new TextEncoder().encode('ab')))).toBe(false);
  });

  test('nulls first, values after', () => {
    expect(compareBytes(indexPart('u64', null, false), indexPart('u64', new Uint8Array(8), false))).toBeLessThan(0);
  });
});

describe('refusals', () => {
  test('values out of range or of the wrong type', () => {
    expect(() => encodeRow(orders, { ...row, id: -1n })).toThrow(/out of range/);
    expect(() => encodeRow(orders, { ...row, owner: 'bob' })).toThrow(/address/);
    expect(() => encodeRow(orders, { ...row, status: null })).toThrow(/cannot be null/);
    expect(() => encodeRow(orders, { ...row, extra: 1 })).toThrow(/Unknown column/);
    expect(() => encodeRow(orders, { ...row, id: 1.5 })).toThrow(/integer/);
  });

  test('keys that cannot be ordered', () => {
    expect(() => keyPart('string', Uint8Array.of(97, 0))).toThrow();
    expect(() => keyPart('string', new Uint8Array(65).fill(97))).toThrow(/64 bytes/);
    expect(() => new Schema({ name: 't', columns: [{ name: 'b', type: 'bytes' }], primaryKey: 'b' })).toThrow();
    expect(() => new Schema({ name: 'T', columns: [{ name: 'a', type: 'u8' }], primaryKey: 'a' })).toThrow();
  });
});

describe('rc-tables arguments', () => {
  test('massa-web3 Args encoding', () => {
    // add('orders') = u32 6 + 'orders'; then the row as a length-prefixed byte array.
    const args = tablesArgs.insert(orders, row);
    expect(toHex(args.slice(0, 10))).toBe('060000006f7264657273');
    expect(toHex(args.slice(10, 14))).toBe('69000000');
    expect(toHex(args.slice(14))).toBe(ROW_HEX);
    expect(toHex(tablesArgs.remove(orders, 7n))).toBe('060000006f72646572730800000007000000' + '00000000');
  });
});
