// Rows and keys in the RustCore Tables format, identical to the AssemblyScript library
// (smart-contract/assembly/lib/tables/codec.ts). Shared test vectors keep the two in step.
import {
  Reader,
  concat,
  fromLe,
  fromUtf8,
  invert,
  leBytes,
  utf8,
} from './bytes';
import {
  Column,
  ColumnDef,
  ColumnType,
  FORMAT_VERSION,
  Index,
  MAX_KEY_LENGTH,
  MAX_KEY_STRING_BYTES,
  Schema,
  fixedSize,
} from './schema';

/** A column value: numbers up to 32 bits, bigint above, strings, bytes, or null. */
export type Value = boolean | number | bigint | string | Uint8Array | null;
export type RowData = Record<string, Value>;

const NULL_MARK = 0;
const VALUE_MARK = 1;

// ------------------------------------------------------------------------------------ keys --

export const schemaPrefix = (): Uint8Array => utf8('rct:v1:schema:');
export const schemaKey = (table: string): Uint8Array => utf8(`rct:v1:schema:${table}`);
export const rowPrefix = (table: string): Uint8Array => utf8(`rct:v1:r:${table}:`);
export const indexPrefix = (table: string, index: string): Uint8Array =>
  utf8(`rct:v1:i:${table}:${index}:`);
export const countKey = (table: string): Uint8Array => utf8(`rct:v1:n:${table}`);

/** A value as it sits in a key: byte order = value order. */
export function keyPart(type: ColumnType, payload: Uint8Array): Uint8Array {
  if (type === 'string' || type === 'address') {
    if (payload.length > MAX_KEY_STRING_BYTES) {
      throw new Error('A key or indexed string is at most 64 bytes');
    }
    if (payload.includes(0)) throw new Error('A key or indexed string cannot contain the character 0');
    return concat(payload, Uint8Array.of(0));
  }
  if (type === 'bytes') throw new Error('Bytes cannot be part of a key');
  const out = payload.slice().reverse();
  if (type === 'i32' || type === 'i64') out[0] ^= 0x80;
  return out;
}

/** A value as it sits in an index key: its mark, then its key part; inverted if descending. */
export function indexPart(type: ColumnType, payload: Uint8Array | null, desc: boolean): Uint8Array {
  const part =
    payload === null ? Uint8Array.of(NULL_MARK) : concat(Uint8Array.of(VALUE_MARK), keyPart(type, payload));
  return desc ? invert(part) : part;
}

export function rowKey(schema: Schema, pk: Value): Uint8Array {
  const payload = encodeValue(schema.primaryKey, pk);
  const key = concat(rowPrefix(schema.name), keyPart(schema.primaryKey.type, payload));
  if (key.length > MAX_KEY_LENGTH) throw new Error('The primary key is too long');
  return key;
}

export function indexKey(schema: Schema, index: Index, row: RowData): Uint8Array {
  const parts = [indexPrefix(schema.name, index.name)];
  for (const c of index.columns) {
    const v = row[c.name] ?? null;
    parts.push(indexPart(c.type, v === null ? null : encodeValue(c, v), index.desc));
  }
  const pk = schema.primaryKey;
  parts.push(keyPart(pk.type, encodeValue(pk, row[pk.name] ?? null)));
  const key = concat(...parts);
  if (key.length > MAX_KEY_LENGTH) throw new Error(`Index ${index.name}: the key is too long`);
  return key;
}

/** The row key an index key points at: the primary key part after the index's values. */
export function rowKeyOfIndexKey(schema: Schema, index: Index, key: Uint8Array): Uint8Array {
  let o = indexPrefix(schema.name, index.name).length;
  const nullMark = index.desc ? 0xff : NULL_MARK;
  const end = index.desc ? 0xff : 0;
  for (const c of index.columns) {
    const mark = key[o++];
    if (mark === nullMark) continue;
    const size = fixedSize(c.type);
    if (size > 0) o += size;
    else {
      while (o < key.length && key[o] !== end) o++;
      o++;
    }
  }
  if (o > key.length) throw new Error('Malformed index key');
  return concat(rowPrefix(schema.name), key.slice(o));
}

// ---------------------------------------------------------------------------------- values --

const MAX_U64 = (1n << 64n) - 1n;
const MAX_U256 = (1n << 256n) - 1n;

function toBigInt(c: Column, v: Value): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  throw new Error(`Column ${c.name} expects an integer, got ${typeof v}`);
}

function inRange(c: Column, v: bigint, min: bigint, max: bigint): bigint {
  if (v < min || v > max) throw new Error(`Column ${c.name}: ${v} is out of range for ${c.type}`);
  return v;
}

/** A value in row encoding (the length of strings and bytes is added by encodeRow). */
export function encodeValue(c: Column, v: Value): Uint8Array {
  if (v === null || v === undefined) throw new Error(`Column ${c.name} cannot be null here`);
  switch (c.type) {
    case 'bool':
      if (typeof v !== 'boolean') throw new Error(`Column ${c.name} expects a boolean`);
      return Uint8Array.of(v ? 1 : 0);
    case 'u8':
      return leBytes(inRange(c, toBigInt(c, v), 0n, 0xffn), 1);
    case 'u16':
      return leBytes(inRange(c, toBigInt(c, v), 0n, 0xffffn), 2);
    case 'u32':
      return leBytes(inRange(c, toBigInt(c, v), 0n, 0xffffffffn), 4);
    case 'i32':
      return leBytes(BigInt.asUintN(32, inRange(c, toBigInt(c, v), -(1n << 31n), (1n << 31n) - 1n)), 4);
    case 'u64':
    case 'timestamp':
      return leBytes(inRange(c, toBigInt(c, v), 0n, MAX_U64), 8);
    case 'i64':
      return leBytes(BigInt.asUintN(64, inRange(c, toBigInt(c, v), -(1n << 63n), (1n << 63n) - 1n)), 8);
    case 'u256':
      return leBytes(inRange(c, toBigInt(c, v), 0n, MAX_U256), 32);
    case 'string':
      if (typeof v !== 'string') throw new Error(`Column ${c.name} expects a string`);
      return utf8(v);
    case 'address':
      if (typeof v !== 'string' || !/^A[US][0-9A-Za-z]+$/.test(v)) {
        throw new Error(`Column ${c.name} expects an address`);
      }
      return utf8(v);
    case 'bytes':
      if (!(v instanceof Uint8Array)) throw new Error(`Column ${c.name} expects a Uint8Array`);
      return v;
  }
}

export function decodeValue(c: Column, b: Uint8Array): Value {
  switch (c.type) {
    case 'bool':
      return b[0] !== 0;
    case 'u8':
    case 'u16':
    case 'u32':
      return Number(fromLe(b));
    case 'i32':
      return Number(BigInt.asIntN(32, fromLe(b)));
    case 'u64':
    case 'timestamp':
    case 'u256':
      return fromLe(b);
    case 'i64':
      return BigInt.asIntN(64, fromLe(b));
    case 'string':
    case 'address':
      return fromUtf8(b);
    case 'bytes':
      return b;
  }
}

export function encodeRow(schema: Schema, row: RowData): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.of(FORMAT_VERSION)];
  for (const c of schema.columns) {
    const v = row[c.name] ?? null;
    if (v === null && !c.nullable) throw new Error(`Column ${c.name} cannot be null`);
    if (c.nullable) parts.push(Uint8Array.of(v === null ? 0 : 1));
    if (v === null) continue;
    const payload = encodeValue(c, v);
    if (fixedSize(c.type) === 0) parts.push(leBytes(BigInt(payload.length), 4));
    parts.push(payload);
  }
  for (const k of Object.keys(row)) schema.column(k); // no unknown columns
  return concat(...parts);
}

export function decodeRow(schema: Schema, data: Uint8Array): RowData {
  const r = new Reader(data);
  if (r.u8() !== FORMAT_VERSION) throw new Error('Unsupported row version');
  const row: RowData = {};
  for (const c of schema.columns) {
    if (r.done()) {
      // Written before this column was added: its default, else null.
      if (!c.defaultBytes && !c.nullable) throw new Error('Truncated row');
      row[c.name] = c.defaultBytes ? decodeValue(c, c.defaultBytes) : null;
      continue;
    }
    if (c.nullable && r.u8() === 0) {
      row[c.name] = null;
      continue;
    }
    let size = fixedSize(c.type);
    if (size === 0) size = Number(fromLe(r.take(4)));
    row[c.name] = decodeValue(c, r.take(size));
  }
  if (!r.done()) throw new Error('Trailing bytes after the row');
  return row;
}

/** Orders two decoded values of one column; null first. */
export function compareValues(a: Value, b: Value): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === 'bigint' || typeof b === 'bigint') {
    const x = BigInt(a as bigint | number);
    const y = BigInt(b as bigint | number);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    // Byte order of UTF-8, the order the index keeps.
    const x = utf8(a);
    const y = utf8(b);
    const n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  }
  const x = Number(a);
  const y = Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** A column with a default value given as a plain value, e.g. `withDefault({ name: 'level', type: 'u32' }, 1)`. */
export function withDefault<T extends ColumnDef>(def: T, value: Value): T & { defaultBytes: Uint8Array } {
  const col: Column = { name: def.name, type: def.type, nullable: def.nullable ?? false, position: 0, defaultBytes: null };
  return { ...def, defaultBytes: encodeValue(col, value) };
}

/** The row-encoded primary key value of a row key (the inverse of keyPart). */
export function pkPayloadOfRowKey(schema: Schema, key: Uint8Array): Uint8Array {
  const part = key.slice(rowPrefix(schema.name).length);
  const type = schema.primaryKey.type;
  if (type === 'string' || type === 'address') return part.slice(0, part.length - 1);
  const be = part.slice();
  if (type === 'i32' || type === 'i64') be[0] ^= 0x80;
  return be.reverse();
}
