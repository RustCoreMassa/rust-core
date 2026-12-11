// Where the SDK reads keys and values: a Massa node, or an in-memory datastore for tests and
// local development. Both order keys the same way (lexicographic bytes).
import { compareBytes, startsWith } from './bytes';

export interface KeyRange {
  /** Only keys starting with these bytes. */
  readonly prefix: Uint8Array;
  readonly start?: Uint8Array;
  /** Default true. */
  readonly startInclusive?: boolean;
  readonly end?: Uint8Array;
  /** Default true. */
  readonly endInclusive?: boolean;
  /** At most this many keys (and never more than the reader's maxKeysPerCall). */
  readonly count: number;
}

export interface DatastoreReader {
  /** Keys of the contract in `range`, ascending. One call to the node. */
  listKeys(range: KeyRange): Promise<Uint8Array[]>;
  /** Values of these keys, null for a missing key. One call to the node. */
  getValues(keys: Uint8Array[]): Promise<(Uint8Array | null)[]>;
  /** The node's page size for keys (500 on Massa). */
  readonly maxKeysPerCall: number;
  /** The most keys whose values one call may ask for. */
  readonly maxValuesPerCall: number;
}

/**
 * What the SDK needs of massa-web3's `PublicAPI` (5.4 or later): pass
 * `new PublicAPI(url)` or `await PublicAPI.fromProvider(provider)`.
 */
export interface MassaPublicApi {
  getAddressesDatastoreKeys(
    params: {
      address: string;
      final?: boolean;
      prefix?: Uint8Array;
      startKey?: Uint8Array;
      inclusiveStartKey?: boolean;
      endKey?: Uint8Array;
      inclusiveEndKey?: boolean;
      maxCount?: number;
    }[],
  ): Promise<{ keys: Uint8Array[] }[]>;
  getDatastoreEntries(
    inputs: { address: string; key: Uint8Array }[],
    final?: boolean,
  ): Promise<(Uint8Array | null)[]>;
}

export interface MassaReaderOptions {
  /** Read the final state (default) or the candidate state, which shows writes sooner. */
  readonly final?: boolean;
  readonly maxKeysPerCall?: number;
  readonly maxValuesPerCall?: number;
}

/** Reads a contract's datastore through a Massa node's public API. */
export function massaReader(
  api: MassaPublicApi,
  contract: string,
  options: MassaReaderOptions = {},
): DatastoreReader {
  const final = options.final ?? true;
  const maxKeysPerCall = options.maxKeysPerCall ?? 500;
  return {
    maxKeysPerCall,
    // massa-web3 batches value reads by 128.
    maxValuesPerCall: options.maxValuesPerCall ?? 128,
    async listKeys(range) {
      const res = await api.getAddressesDatastoreKeys([
        {
          address: contract,
          final,
          prefix: range.prefix,
          startKey: range.start,
          inclusiveStartKey: range.start ? (range.startInclusive ?? true) : undefined,
          endKey: range.end,
          inclusiveEndKey: range.end ? (range.endInclusive ?? true) : undefined,
          maxCount: Math.min(range.count, maxKeysPerCall),
        },
      ]);
      return res[0]?.keys ?? [];
    },
    getValues(keys) {
      if (keys.length === 0) return Promise.resolve([]);
      return api.getDatastoreEntries(
        keys.map((key) => ({ address: contract, key })),
        final,
      );
    },
  };
}

/**
 * A sorted in-memory datastore behaving like the node (same ordering, same page limits), which
 * counts the calls made to it. For tests, demos and estimating how many calls a query takes.
 */
export class MemoryDatastore implements DatastoreReader {
  private keys: Uint8Array[] = [];
  private values = new Map<string, Uint8Array>();
  /** New keys appended unsorted (bulk loading); sorted before the next read. */
  private dirty = false;
  private bulk = false;
  calls = { listKeys: 0, getValues: 0 };

  constructor(
    readonly maxKeysPerCall = 500,
    readonly maxValuesPerCall = 128,
  ) {}

  get size(): number {
    return this.keys.length;
  }

  resetCalls(): void {
    this.calls = { listKeys: 0, getValues: 0 };
  }

  /** Runs `fn` with inserts appended unsorted, then sorts once: fast loading of many rows. */
  load(fn: () => void): void {
    this.bulk = true;
    try {
      fn();
    } finally {
      this.bulk = false;
      this.sort();
    }
  }

  set(key: Uint8Array, value: Uint8Array): void {
    const id = idOf(key);
    if (!this.values.has(id)) {
      if (this.bulk) {
        this.keys.push(key.slice());
        this.dirty = true;
      } else {
        this.sort();
        this.keys.splice(this.lowerBound(key), 0, key.slice());
      }
    }
    this.values.set(id, value.slice());
  }

  delete(key: Uint8Array): void {
    const id = idOf(key);
    if (!this.values.delete(id)) return;
    this.sort();
    this.keys.splice(this.lowerBound(key), 1);
  }

  private sort(): void {
    if (!this.dirty) return;
    this.keys.sort(compareBytes);
    this.dirty = false;
  }

  /** Every key under a prefix, sorted (no call counted: a local helper). */
  keysWithPrefix(prefix: Uint8Array): Uint8Array[] {
    this.sort();
    const out: Uint8Array[] = [];
    for (let i = this.lowerBound(prefix); i < this.keys.length && startsWith(this.keys[i], prefix); i++) {
      out.push(this.keys[i].slice());
    }
    return out;
  }

  get(key: Uint8Array): Uint8Array | null {
    return this.values.get(idOf(key)) ?? null;
  }

  has(key: Uint8Array): boolean {
    return this.values.has(idOf(key));
  }

  async listKeys(range: KeyRange): Promise<Uint8Array[]> {
    this.calls.listKeys++;
    this.sort();
    const max = Math.min(range.count, this.maxKeysPerCall);
    let i = this.lowerBound(range.start && compareBytes(range.start, range.prefix) > 0 ? range.start : range.prefix);
    const out: Uint8Array[] = [];
    for (; i < this.keys.length && out.length < max; i++) {
      const k = this.keys[i];
      if (!startsWith(k, range.prefix)) {
        if (compareBytes(k, range.prefix) > 0) break;
        continue;
      }
      if (range.start) {
        const c = compareBytes(k, range.start);
        if (c < 0 || (c === 0 && range.startInclusive === false)) continue;
      }
      if (range.end) {
        const c = compareBytes(k, range.end);
        if (c > 0 || (c === 0 && range.endInclusive === false)) break;
      }
      out.push(k.slice());
    }
    return out;
  }

  async getValues(keys: Uint8Array[]): Promise<(Uint8Array | null)[]> {
    this.calls.getValues++;
    if (keys.length > this.maxValuesPerCall) throw new Error('Too many keys in one call');
    return keys.map((k) => this.get(k));
  }

  private lowerBound(key: Uint8Array): number {
    let lo = 0;
    let hi = this.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareBytes(this.keys[mid], key) < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
}

function idOf(key: Uint8Array): string {
  let s = '';
  for (const b of key) s += String.fromCharCode(b);
  return s;
}
