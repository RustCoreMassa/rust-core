// RustCore Tables: a table's definition and its on-chain format (docs/TABLES.md, "Format").
//
// The schema is stored under `rct:v1:schema:<table>` so that anyone (the TypeScript SDK, another
// contract, an explorer) can decode the table's rows and indexes without knowing the contract.
// Format v1, all integers little-endian:
//   u8 version (1) · u16 revision (+1 at each change) · u8 column count · per column: u8 name
//   length, name, u8 type, u8 flags (1 nullable, 2 has a default), then if it has a default:
//   u32 length and the default value in row encoding · u8 primary-key column · u8 index count ·
//   per index: u8 name length, name, u8 flags (1 descending, 2 building), u8 column count,
//   u8 column positions.
//
// Columns are only ever appended, so positions never move: a row written before a column was
// added simply ends early, and reads give it the column's default (or null).
import { bytesToString, stringToBytes } from '@massalabs/as-types';

export const FORMAT_VERSION: u8 = 1;

// Column types. The numbers are part of the format: never renumber.
export const T_BOOL: u8 = 1;
export const T_U8: u8 = 2;
export const T_U16: u8 = 3;
export const T_U32: u8 = 4;
export const T_U64: u8 = 5;
export const T_I32: u8 = 6;
export const T_I64: u8 = 7;
export const T_U256: u8 = 8;
export const T_STRING: u8 = 9;
export const T_ADDRESS: u8 = 10;
export const T_BYTES: u8 = 11;
/** Milliseconds since the Unix epoch, stored as a u64. */
export const T_TIMESTAMP: u8 = 12;

/** Column flag: the column accepts null. */
export const COL_NULLABLE: u8 = 1;
/** Column flag: a default value follows (given to rows written before the column existed). */
export const COL_DEFAULT: u8 = 2;
/** Index flag: the index is kept in descending order. */
export const IDX_DESC: u8 = 1;
/** Index flag: added to a table that had rows, and not built for all of them yet. */
export const IDX_BUILDING: u8 = 2;

export const MAX_NAME_LENGTH = 32;
export const MAX_COLUMNS = 64;
export const MAX_INDEXES = 16;
export const MAX_INDEX_COLUMNS = 4;
/** Largest string or address value a key may hold (primary key or indexed column), in bytes. */
export const MAX_KEY_STRING_BYTES = 64;

/** Fixed size of a type's value, or 0 when the value carries its length (string, address, bytes). */
export function fixedSize(type: u8): i32 {
  if (type == T_BOOL || type == T_U8) return 1;
  if (type == T_U16) return 2;
  if (type == T_U32 || type == T_I32) return 4;
  if (type == T_U64 || type == T_I64 || type == T_TIMESTAMP) return 8;
  if (type == T_U256) return 32;
  return 0;
}

export function isValidType(type: u8): bool {
  return type >= T_BOOL && type <= T_TIMESTAMP;
}

/** Bytes cannot be ordered in a key (they may hold 0x00): no primary key or index on them. */
export function isKeyable(type: u8): bool {
  return isValidType(type) && type != T_BYTES;
}

/** Table, column and index names: 1 to 32 of a-z, 0-9 and _. */
export function assertName(name: string, what: string): void {
  assert(name.length > 0 && name.length <= MAX_NAME_LENGTH, what + ' name must be 1 to 32 characters');
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    const ok = (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c == 95;
    assert(ok, what + ' name may only use a-z, 0-9 and _');
  }
}

export class Column {
  /** Value (row encoding, see Val) given to rows written before the column was added. */
  defaultValue: StaticArray<u8> | null = null;

  constructor(
    public name: string,
    public type: u8,
    public nullable: bool = false,
  ) {}

  /** Sets the default value, from Val (e.g. `Column.u64('level').withDefault(Val.u64(1))`). */
  withDefault(value: StaticArray<u8>): Column {
    this.defaultValue = value;
    return this;
  }

  static bool(name: string, nullable: bool = false): Column {
    return new Column(name, T_BOOL, nullable);
  }
  static u8(name: string, nullable: bool = false): Column {
    return new Column(name, T_U8, nullable);
  }
  static u16(name: string, nullable: bool = false): Column {
    return new Column(name, T_U16, nullable);
  }
  static u32(name: string, nullable: bool = false): Column {
    return new Column(name, T_U32, nullable);
  }
  static u64(name: string, nullable: bool = false): Column {
    return new Column(name, T_U64, nullable);
  }
  static i32(name: string, nullable: bool = false): Column {
    return new Column(name, T_I32, nullable);
  }
  static i64(name: string, nullable: bool = false): Column {
    return new Column(name, T_I64, nullable);
  }
  static u256(name: string, nullable: bool = false): Column {
    return new Column(name, T_U256, nullable);
  }
  static string(name: string, nullable: bool = false): Column {
    return new Column(name, T_STRING, nullable);
  }
  static address(name: string, nullable: bool = false): Column {
    return new Column(name, T_ADDRESS, nullable);
  }
  static bytes(name: string, nullable: bool = false): Column {
    return new Column(name, T_BYTES, nullable);
  }
  static timestamp(name: string, nullable: bool = false): Column {
    return new Column(name, T_TIMESTAMP, nullable);
  }
}

export class Index {
  /** Positions of the indexed columns in the table, filled in by the schema. */
  positions: u8[] = [];
  /** Not built for every row yet: readers must not use it (see Table.addIndex). */
  building: bool = false;

  constructor(
    public name: string,
    public columns: string[],
    public desc: bool = false,
  ) {}

  static on(name: string, columns: string[], desc: bool = false): Index {
    return new Index(name, columns, desc);
  }
}

export class Schema {
  pk: u8 = 0;
  revision: u16 = 0;

  constructor(
    public table: string,
    public columns: Column[],
    pkColumn: string,
    public indexes: Index[],
  ) {
    assertName(table, 'Table');
    assert(columns.length > 0 && columns.length <= MAX_COLUMNS, 'A table has 1 to 64 columns');
    assert(indexes.length <= MAX_INDEXES, 'A table has at most 16 indexes');
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i];
      assertName(c.name, 'Column');
      assert(isValidType(c.type), 'Unknown column type');
      for (let j = 0; j < i; j++) assert(columns[j].name != c.name, 'Duplicate column ' + c.name);
      const d = c.defaultValue;
      if (d != null) {
        const size = fixedSize(c.type);
        assert(size == 0 || d.length == size, 'Column ' + c.name + ': the default has the wrong size');
      }
    }
    const pk = this.position(pkColumn);
    assert(pk >= 0, 'The primary key ' + pkColumn + ' is not a column');
    this.pk = u8(pk);
    assert(!columns[pk].nullable, 'The primary key cannot be nullable');
    assert(isKeyable(columns[pk].type), 'The primary key cannot be of type bytes');
    for (let i = 0; i < indexes.length; i++) {
      const idx = indexes[i];
      assertName(idx.name, 'Index');
      for (let j = 0; j < i; j++) assert(indexes[j].name != idx.name, 'Duplicate index ' + idx.name);
      assert(
        idx.columns.length > 0 && idx.columns.length <= MAX_INDEX_COLUMNS,
        'An index has 1 to 4 columns',
      );
      const positions: u8[] = [];
      for (let k = 0; k < idx.columns.length; k++) {
        const p = this.position(idx.columns[k]);
        assert(p >= 0, 'Index ' + idx.name + ': unknown column ' + idx.columns[k]);
        assert(isKeyable(columns[p].type), 'Index ' + idx.name + ': bytes cannot be indexed');
        positions.push(u8(p));
      }
      idx.positions = positions;
    }
  }

  position(column: string): i32 {
    for (let i = 0; i < this.columns.length; i++) if (this.columns[i].name == column) return i;
    return -1;
  }

  serialize(): StaticArray<u8> {
    const out: u8[] = [FORMAT_VERSION, u8(this.revision & 0xff), u8(this.revision >> 8)];
    out.push(u8(this.columns.length));
    for (let i = 0; i < this.columns.length; i++) serializeColumn(out, this.columns[i]);
    out.push(this.pk);
    out.push(u8(this.indexes.length));
    for (let i = 0; i < this.indexes.length; i++) {
      const idx = this.indexes[i];
      pushName(out, idx.name);
      out.push((idx.desc ? IDX_DESC : 0) | (idx.building ? IDX_BUILDING : 0));
      out.push(u8(idx.positions.length));
      for (let k = 0; k < idx.positions.length; k++) out.push(idx.positions[k]);
    }
    return StaticArray.fromArray<u8>(out);
  }

  /** Decodes and validates a stored or submitted schema. */
  static deserialize(table: string, data: StaticArray<u8>): Schema {
    const r = new Reader(data);
    assert(r.u8() == FORMAT_VERSION, 'Unsupported schema version');
    const revision = u16(r.u8()) | (u16(r.u8()) << 8);
    const n = r.u8();
    const columns: Column[] = [];
    for (let i: u8 = 0; i < n; i++) columns.push(readColumn(r));
    const pk = r.u8();
    assert(pk < n, 'Invalid primary key');
    const ni = r.u8();
    const indexes: Index[] = [];
    for (let i: u8 = 0; i < ni; i++) {
      const name = r.name();
      const flags = r.u8();
      const nc = r.u8();
      const cols: string[] = [];
      for (let k: u8 = 0; k < nc; k++) {
        const p = r.u8();
        assert(p < n, 'Invalid index column');
        cols.push(columns[p].name);
      }
      const idx = new Index(name, cols, (flags & IDX_DESC) != 0);
      idx.building = (flags & IDX_BUILDING) != 0;
      indexes.push(idx);
    }
    assert(r.done(), 'Trailing bytes after the schema');
    const schema = new Schema(table, columns, columns[pk].name, indexes);
    schema.revision = revision;
    return schema;
  }
}

/** A column in the schema format (also the argument format of RC-Tables' addColumn). */
export function serializeColumn(out: u8[], c: Column): void {
  pushName(out, c.name);
  out.push(c.type);
  const d = c.defaultValue;
  out.push((c.nullable ? COL_NULLABLE : 0) | (d != null ? COL_DEFAULT : 0));
  if (d != null) {
    const n = d.length;
    out.push(u8(n & 0xff));
    out.push(u8((n >> 8) & 0xff));
    out.push(u8((n >> 16) & 0xff));
    out.push(u8((n >> 24) & 0xff));
    for (let i = 0; i < n; i++) out.push(d[i]);
  }
}

export function readColumn(r: Reader): Column {
  const name = r.name();
  const type = r.u8();
  const flags = r.u8();
  const c = new Column(name, type, (flags & COL_NULLABLE) != 0);
  if ((flags & COL_DEFAULT) != 0) {
    const len = i32(r.u8()) | (i32(r.u8()) << 8) | (i32(r.u8()) << 16) | (i32(r.u8()) << 24);
    c.defaultValue = r.take(len);
  }
  return c;
}

function pushName(out: u8[], name: string): void {
  const b = stringToBytes(name);
  out.push(u8(b.length));
  for (let i = 0; i < b.length; i++) out.push(b[i]);
}

/** Sequential reader over a byte array, failing on truncated input. */
export class Reader {
  offset: i32 = 0;
  constructor(public data: StaticArray<u8>) {}

  u8(): u8 {
    assert(this.offset < this.data.length, 'Truncated data');
    return this.data[this.offset++];
  }

  take(n: i32): StaticArray<u8> {
    assert(n >= 0 && this.offset + n <= this.data.length, 'Truncated data');
    const out = new StaticArray<u8>(n);
    for (let i = 0; i < n; i++) out[i] = this.data[this.offset + i];
    this.offset += n;
    return out;
  }

  name(): string {
    const len = i32(this.u8());
    return bytesToString(this.take(len));
  }

  done(): bool {
    return this.offset == this.data.length;
  }
}
