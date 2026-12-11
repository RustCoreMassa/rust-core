// RustCore Tables: rows and keys (docs/TABLES.md, "Format").
//
// Keys, all under `rct:v1:` (table and index names cannot hold ':', so prefixes never overlap):
//   rct:v1:schema:<table>                     the schema (schema.ts)
//   rct:v1:r:<table>:<pk>                     a row
//   rct:v1:i:<table>:<index>:<values><pk>     a secondary index entry, empty value
//   rct:v1:n:<table>                          the row count, u64 little-endian
//
// Values inside keys are encoded so that byte order is value order, which makes a key range on
// the node a value range: integers big-endian (signed ones with the sign bit flipped), strings and
// addresses as UTF-8 followed by 0x00 (so they may not contain 0x00). Inside an index, each value
// starts with 0x01, or is a single 0x00 for null (nulls sort first); a descending index stores
// every byte of its values inverted.
//
// A row: u8 version (1), then per column in schema order: a presence byte (0 or 1) if the column
// is nullable, then the value: fixed-size types little-endian, string / address / bytes as a
// u32 little-endian length and the bytes. A row may end before the last columns: those were
// added after it was written and read as their default (or null).
import { stringToBytes, bytesToString, bytesToU256, u256ToBytes } from '@massalabs/as-types';
import { Address } from '@massalabs/massa-as-sdk';
import { u256 } from 'as-bignum/assembly';
import {
  FORMAT_VERSION,
  MAX_KEY_STRING_BYTES,
  Reader,
  Schema,
  T_ADDRESS,
  T_BOOL,
  T_I32,
  T_I64,
  T_STRING,
  fixedSize,
} from './schema';

export const MAX_KEY_LENGTH = 255;

const NULL_MARK: u8 = 0;
const VALUE_MARK: u8 = 1;

// ---------------------------------------------------------------------------------- keys ----

export function schemaKey(table: string): StaticArray<u8> {
  return stringToBytes('rct:v1:schema:' + table);
}

export function rowPrefix(table: string): StaticArray<u8> {
  return stringToBytes('rct:v1:r:' + table + ':');
}

export function indexPrefix(table: string, index: string): StaticArray<u8> {
  return stringToBytes('rct:v1:i:' + table + ':' + index + ':');
}

export function countKey(table: string): StaticArray<u8> {
  return stringToBytes('rct:v1:n:' + table);
}

/** A value as it sits in a key, ordered like the value. */
export function keyPart(type: u8, value: StaticArray<u8>): StaticArray<u8> {
  if (type == T_STRING || type == T_ADDRESS) {
    assert(value.length <= MAX_KEY_STRING_BYTES, 'A key or indexed string is at most 64 bytes');
    const out = new StaticArray<u8>(value.length + 1);
    for (let i = 0; i < value.length; i++) {
      assert(value[i] != 0, 'A key or indexed string cannot contain the character 0');
      out[i] = value[i];
    }
    out[value.length] = 0;
    return out;
  }
  // Fixed size: little-endian in the row, big-endian in the key.
  const n = value.length;
  const out = new StaticArray<u8>(n);
  for (let i = 0; i < n; i++) out[i] = value[n - 1 - i];
  if (type == T_I32 || type == T_I64) out[0] ^= 0x80;
  return out;
}

/** A value as it sits in an index key: its mark, its key part, inverted if descending. */
export function indexPart(type: u8, value: StaticArray<u8> | null, desc: bool): StaticArray<u8> {
  let out: StaticArray<u8>;
  if (value == null) {
    out = [NULL_MARK];
  } else {
    const part = keyPart(type, value);
    out = new StaticArray<u8>(part.length + 1);
    out[0] = VALUE_MARK;
    for (let i = 0; i < part.length; i++) out[i + 1] = part[i];
  }
  if (desc) for (let i = 0; i < out.length; i++) out[i] = ~out[i];
  return out;
}

export function concat(a: StaticArray<u8>, b: StaticArray<u8>): StaticArray<u8> {
  const out = new StaticArray<u8>(a.length + b.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i];
  for (let i = 0; i < b.length; i++) out[a.length + i] = b[i];
  return out;
}

export function startsWith(key: StaticArray<u8>, prefix: StaticArray<u8>): bool {
  if (key.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (key[i] != prefix[i]) return false;
  return true;
}

export function bytesEqual(a: StaticArray<u8>, b: StaticArray<u8>): bool {
  return a.length == b.length && startsWith(a, b);
}

/** Lexicographic comparison of two keys, as the node orders them. */
export function compareBytes(a: StaticArray<u8>, b: StaticArray<u8>): i32 {
  const n = min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] != b[i]) return i32(a[i]) - i32(b[i]);
  return a.length - b.length;
}

// --------------------------------------------------------------------------------- values ---

/** Values in their row encoding, for building rows and primary keys. */
export class Val {
  static bool(v: bool): StaticArray<u8> {
    return [v ? 1 : 0];
  }
  static u8(v: u8): StaticArray<u8> {
    return [v];
  }
  static u16(v: u16): StaticArray<u8> {
    return le(u64(v), 2);
  }
  static u32(v: u32): StaticArray<u8> {
    return le(u64(v), 4);
  }
  static u64(v: u64): StaticArray<u8> {
    return le(v, 8);
  }
  static i32(v: i32): StaticArray<u8> {
    return le(u64(u32(v)), 4);
  }
  static i64(v: i64): StaticArray<u8> {
    return le(u64(v), 8);
  }
  static timestamp(ms: u64): StaticArray<u8> {
    return le(ms, 8);
  }
  static u256(v: u256): StaticArray<u8> {
    return u256ToBytes(v);
  }
  static string(v: string): StaticArray<u8> {
    return stringToBytes(v);
  }
  static address(v: Address): StaticArray<u8> {
    return stringToBytes(v.toString());
  }
  static bytes(v: StaticArray<u8>): StaticArray<u8> {
    return v;
  }
}

function le(v: u64, n: i32): StaticArray<u8> {
  const out = new StaticArray<u8>(n);
  for (let i = 0; i < n; i++) out[i] = u8((v >> (u64(i) * 8)) & 0xff);
  return out;
}

function fromLe(b: StaticArray<u8>): u64 {
  let v: u64 = 0;
  for (let i = b.length - 1; i >= 0; i--) v = (v << 8) | u64(b[i]);
  return v;
}

/** One row: each column's value in row encoding, or null. */
export class Row {
  values: Array<StaticArray<u8> | null> = [];

  push(v: StaticArray<u8> | null): Row {
    this.values.push(v);
    return this;
  }
  bool(v: bool): Row {
    return this.push(Val.bool(v));
  }
  u8(v: u8): Row {
    return this.push(Val.u8(v));
  }
  u16(v: u16): Row {
    return this.push(Val.u16(v));
  }
  u32(v: u32): Row {
    return this.push(Val.u32(v));
  }
  u64(v: u64): Row {
    return this.push(Val.u64(v));
  }
  i32(v: i32): Row {
    return this.push(Val.i32(v));
  }
  i64(v: i64): Row {
    return this.push(Val.i64(v));
  }
  timestamp(ms: u64): Row {
    return this.push(Val.timestamp(ms));
  }
  u256(v: u256): Row {
    return this.push(Val.u256(v));
  }
  string(v: string): Row {
    return this.push(Val.string(v));
  }
  address(v: Address): Row {
    return this.push(Val.address(v));
  }
  bytes(v: StaticArray<u8>): Row {
    return this.push(Val.bytes(v));
  }
  null(): Row {
    return this.push(null);
  }

  isNull(i: i32): bool {
    return this.values[i] == null;
  }
  raw(i: i32): StaticArray<u8> {
    const v = this.values[i];
    assert(v != null, 'The value is null');
    return v!;
  }
  getBool(i: i32): bool {
    return this.raw(i)[0] != 0;
  }
  getU8(i: i32): u8 {
    return this.raw(i)[0];
  }
  getU16(i: i32): u16 {
    return u16(fromLe(this.raw(i)));
  }
  getU32(i: i32): u32 {
    return u32(fromLe(this.raw(i)));
  }
  getU64(i: i32): u64 {
    return fromLe(this.raw(i));
  }
  getI32(i: i32): i32 {
    return i32(u32(fromLe(this.raw(i))));
  }
  getI64(i: i32): i64 {
    return i64(fromLe(this.raw(i)));
  }
  getTimestamp(i: i32): u64 {
    return fromLe(this.raw(i));
  }
  getU256(i: i32): u256 {
    return bytesToU256(this.raw(i));
  }
  getString(i: i32): string {
    return bytesToString(this.raw(i));
  }
  getAddress(i: i32): Address {
    return new Address(bytesToString(this.raw(i)));
  }
  getBytes(i: i32): StaticArray<u8> {
    return this.raw(i);
  }
}

/** Checks a row against the schema; the message names the column at fault. */
export function assertRow(schema: Schema, row: Row): void {
  assert(row.values.length == schema.columns.length, 'The row has the wrong number of values');
  for (let i = 0; i < schema.columns.length; i++) {
    const c = schema.columns[i];
    const v = row.values[i];
    if (v == null) {
      assert(c.nullable, 'Column ' + c.name + ' cannot be null');
      continue;
    }
    const size = fixedSize(c.type);
    if (size > 0) assert(v.length == size, 'Column ' + c.name + ' has a value of the wrong size');
    if (c.type == T_BOOL) assert(v[0] <= 1, 'Column ' + c.name + ' must be true or false');
    if (c.type == T_ADDRESS) {
      const s = bytesToString(v);
      assert(
        s.length > 2 && (s.startsWith('AU') || s.startsWith('AS')),
        'Column ' + c.name + ' must be an address',
      );
    }
  }
}

export function encodeRow(schema: Schema, row: Row): StaticArray<u8> {
  const out: u8[] = [FORMAT_VERSION];
  for (let i = 0; i < schema.columns.length; i++) {
    const c = schema.columns[i];
    const v = row.values[i];
    if (c.nullable) out.push(v == null ? 0 : 1);
    if (v == null) continue;
    if (fixedSize(c.type) == 0) {
      const len = le(u64(v.length), 4);
      for (let k = 0; k < 4; k++) out.push(len[k]);
    }
    for (let k = 0; k < v.length; k++) out.push(v[k]);
  }
  return StaticArray.fromArray<u8>(out);
}

export function decodeRow(schema: Schema, data: StaticArray<u8>): Row {
  const r = new Reader(data);
  assert(r.u8() == FORMAT_VERSION, 'Unsupported row version');
  const row = new Row();
  for (let i = 0; i < schema.columns.length; i++) {
    const c = schema.columns[i];
    if (r.done()) {
      // Written before this column was added: its default, else null.
      assert(c.defaultValue != null || c.nullable, 'Truncated row');
      row.push(c.defaultValue);
      continue;
    }
    if (c.nullable && r.u8() == 0) {
      row.push(null);
      continue;
    }
    let size = fixedSize(c.type);
    if (size == 0) size = i32(fromLe(r.take(4)));
    row.push(r.take(size));
  }
  assert(r.done(), 'Trailing bytes after the row');
  return row;
}
