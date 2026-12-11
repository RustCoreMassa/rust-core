// A table's definition, in the format the AssemblyScript library stores under
// `rct:v1:schema:<table>` (smart-contract/assembly/lib/tables/schema.ts, docs/TABLES.md).
import { Reader, fromUtf8, utf8 } from './bytes';

export const FORMAT_VERSION = 1;

export type ColumnType =
  | 'bool'
  | 'u8'
  | 'u16'
  | 'u32'
  | 'u64'
  | 'i32'
  | 'i64'
  | 'u256'
  | 'string'
  | 'address'
  | 'bytes'
  | 'timestamp';

/** Type numbers of the format: never renumber. */
export const TYPE_IDS: Record<ColumnType, number> = {
  bool: 1,
  u8: 2,
  u16: 3,
  u32: 4,
  u64: 5,
  i32: 6,
  i64: 7,
  u256: 8,
  string: 9,
  address: 10,
  bytes: 11,
  timestamp: 12,
};

const TYPES_BY_ID = new Map<number, ColumnType>(
  Object.entries(TYPE_IDS).map(([k, v]) => [v, k as ColumnType]),
);

export const MAX_NAME_LENGTH = 32;
export const MAX_COLUMNS = 64;
export const MAX_INDEXES = 16;
export const MAX_INDEX_COLUMNS = 4;
export const MAX_KEY_STRING_BYTES = 64;
export const MAX_KEY_LENGTH = 255;

export interface ColumnDef {
  readonly name: string;
  readonly type: ColumnType;
  readonly nullable?: boolean;
}

export interface IndexDef {
  readonly name: string;
  readonly columns: readonly string[];
  readonly desc?: boolean;
}

export interface TableDef {
  readonly name: string;
  readonly columns: readonly ColumnDef[];
  readonly primaryKey: string;
  readonly indexes?: readonly IndexDef[];
}

export interface Column {
  readonly name: string;
  readonly type: ColumnType;
  readonly nullable: boolean;
  readonly position: number;
}

export interface Index {
  readonly name: string;
  readonly columns: readonly Column[];
  readonly desc: boolean;
}

/** Fixed size of a type's value in bytes, or 0 when the value carries its length. */
export function fixedSize(type: ColumnType): number {
  switch (type) {
    case 'bool':
    case 'u8':
      return 1;
    case 'u16':
      return 2;
    case 'u32':
    case 'i32':
      return 4;
    case 'u64':
    case 'i64':
    case 'timestamp':
      return 8;
    case 'u256':
      return 32;
    default:
      return 0;
  }
}

export function isKeyable(type: ColumnType): boolean {
  return type !== 'bytes';
}

function assertName(name: string, what: string): void {
  if (!/^[a-z0-9_]{1,32}$/.test(name)) {
    throw new Error(`${what} name "${name}" must be 1 to 32 of a-z, 0-9 and _`);
  }
}

export class Schema {
  readonly columns: readonly Column[];
  readonly primaryKey: Column;
  readonly indexes: readonly Index[];

  constructor(readonly def: TableDef) {
    assertName(def.name, 'Table');
    if (def.columns.length === 0 || def.columns.length > MAX_COLUMNS) {
      throw new Error('A table has 1 to 64 columns');
    }
    const seen = new Set<string>();
    this.columns = def.columns.map((c, position) => {
      assertName(c.name, 'Column');
      if (!(c.type in TYPE_IDS)) throw new Error(`Unknown column type ${c.type}`);
      if (seen.has(c.name)) throw new Error(`Duplicate column ${c.name}`);
      seen.add(c.name);
      return { name: c.name, type: c.type, nullable: c.nullable ?? false, position };
    });
    const pk = this.column(def.primaryKey);
    if (pk.nullable) throw new Error('The primary key cannot be nullable');
    if (!isKeyable(pk.type)) throw new Error('The primary key cannot be of type bytes');
    this.primaryKey = pk;
    const indexes = def.indexes ?? [];
    if (indexes.length > MAX_INDEXES) throw new Error('A table has at most 16 indexes');
    const names = new Set<string>();
    this.indexes = indexes.map((idx) => {
      assertName(idx.name, 'Index');
      if (names.has(idx.name)) throw new Error(`Duplicate index ${idx.name}`);
      names.add(idx.name);
      if (idx.columns.length === 0 || idx.columns.length > MAX_INDEX_COLUMNS) {
        throw new Error('An index has 1 to 4 columns');
      }
      const columns = idx.columns.map((n) => {
        const c = this.column(n);
        if (!isKeyable(c.type)) throw new Error(`Index ${idx.name}: bytes cannot be indexed`);
        return c;
      });
      return { name: idx.name, columns, desc: idx.desc ?? false };
    });
  }

  get name(): string {
    return this.def.name;
  }

  column(name: string): Column {
    const c = this.columns.find((x) => x.name === name);
    if (!c) throw new Error(`Unknown column ${name} in table ${this.def.name}`);
    return c;
  }

  index(name: string): Index {
    const i = this.indexes.find((x) => x.name === name);
    if (!i) throw new Error(`Unknown index ${name} in table ${this.def.name}`);
    return i;
  }

  serialize(): Uint8Array {
    const out: number[] = [FORMAT_VERSION, this.columns.length];
    const name = (s: string) => {
      const b = utf8(s);
      out.push(b.length, ...b);
    };
    for (const c of this.columns) {
      name(c.name);
      out.push(TYPE_IDS[c.type], c.nullable ? 1 : 0);
    }
    out.push(this.primaryKey.position, this.indexes.length);
    for (const idx of this.indexes) {
      name(idx.name);
      out.push(idx.desc ? 1 : 0, idx.columns.length, ...idx.columns.map((c) => c.position));
    }
    return Uint8Array.from(out);
  }

  static deserialize(table: string, data: Uint8Array): Schema {
    const r = new Reader(data);
    if (r.u8() !== FORMAT_VERSION) throw new Error('Unsupported schema version');
    const name = () => fromUtf8(r.take(r.u8()));
    const n = r.u8();
    const columns: ColumnDef[] = [];
    for (let i = 0; i < n; i++) {
      const cname = name();
      const typeId = r.u8();
      const type = TYPES_BY_ID.get(typeId);
      if (!type) throw new Error(`Unknown column type ${typeId}`);
      columns.push({ name: cname, type, nullable: (r.u8() & 1) !== 0 });
    }
    const pk = r.u8();
    if (pk >= n) throw new Error('Invalid primary key');
    const indexes: IndexDef[] = [];
    const ni = r.u8();
    for (let i = 0; i < ni; i++) {
      const iname = name();
      const desc = (r.u8() & 1) !== 0;
      const nc = r.u8();
      const cols: string[] = [];
      for (let k = 0; k < nc; k++) {
        const p = r.u8();
        if (p >= n) throw new Error('Invalid index column');
        cols.push(columns[p].name);
      }
      indexes.push({ name: iname, columns: cols, desc });
    }
    if (!r.done()) throw new Error('Trailing bytes after the schema');
    return new Schema({ name: table, columns, primaryKey: columns[pk].name, indexes });
  }
}
