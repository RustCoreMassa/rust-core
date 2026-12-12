import { Injectable, InjectionToken, inject } from '@angular/core';
import {
  KIND_COLLECTION,
  KIND_TOKEN,
  Listing,
  Project,
  ProjectKind,
  SOURCE_IMPORTED,
  SOURCE_LAUNCHED,
  Sale,
} from '../launchpad/records';
import { Launch, Trade } from '../fairlaunch/records';
import { CollectionState } from '../launchpad/collection-reader';
import { Holder } from '../launchpad/holders';
import { Presale, Tokenomics } from '../launchpad/records';
import { TokenState } from '../launchpad/token-reader';
import { NetworkStore } from '../network/network-store';
import { NETWORKS, NetworkId } from '../network/networks';
import { stripHidden } from '../utils/hidden-chars';
import {
  LaunchpadSettings,
  PresaleWallet,
  RawCollectionContract,
  RawContribution,
  RawFairLaunch,
  RawLaunchpad,
  RawPresale,
  RawPresaleWallet,
  RawToken,
  RawTokenBalance,
  RawTokenomics,
  RawTrade,
  collectionState,
  fromHex,
  holder,
  launch,
  launchpadSettings,
  presale,
  presaleWallet,
  tokenState,
  tokenomics,
  trade,
} from './api-records';

/** The HTTP client of the RustCore API. Replaced in tests. */
export const API_FETCH = new InjectionToken<typeof fetch>('API_FETCH', {
  providedIn: 'root',
  factory: () => (input, init) => fetch(input, init),
});

/** The API's largest page. */
export const API_PAGE_LIMIT = 200;
/** How long a status answer (usable or not) is kept before the API is asked again. */
const STATUS_TTL_MS = 60_000;
const TIMEOUT_MS = 8_000;
/** Retries of a request the API's rate limit refused (429). */
const MAX_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 5_000;

/** What the app needs of `/status`. */
export interface IndexerStatus {
  /** Start of the indexer's latest round. */
  readonly syncedAt: Date | null;
  readonly intervalSeconds: number;
  /** The indexed Launchpad's version. */
  readonly version: string | null;
}

/** `/collections/{address}/stats`, amounts as bigint. */
export interface IndexedStats {
  readonly nfts: number;
  readonly holders: number;
  readonly listed: number;
  readonly floorPrice: bigint | null;
  readonly sales: number;
  readonly volume: bigint;
  readonly lastPrice: bigint | null;
}

/** One NFT with its holder, and the holder's listing if any. */
export interface IndexedNft {
  readonly collection: string;
  readonly tokenId: bigint;
  readonly owner: string;
  readonly listingId: bigint | null;
  readonly price: bigint | null;
}

/** A listing of one seller with what the API knows of it (the approval isn't indexed). */
export interface IndexedListing {
  readonly listing: Listing;
  /** The seller still holds the NFT, per the indexed holders. */
  readonly sellerHolds: boolean;
  /** The marketplace may move the NFT (its approval or the seller's approval for all). */
  readonly approved: boolean;
  readonly expired: boolean;
}

/** An error answer of the API (RFC 9457 problem details). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RawStatus {
  launchpad: string;
  stale: boolean;
  syncedAt: string | null;
  intervalSeconds: number;
  version: string | null;
}

interface RawStats {
  nfts: number;
  holders: number;
  listed: number;
  floorPrice: string | null;
  sales: number;
  volume: string;
  lastPrice: string | null;
}

interface RawNft {
  collection: string;
  tokenId: string;
  owner: string;
  listingId: number | null;
  price: string | null;
}

interface RawListing {
  id: number;
  collectionId: number;
  collection: string;
  tokenId: string;
  seller: string;
  price: string;
  createdAt: string;
  expiresAt: string | null;
  feeBps: number;
  royaltyBps: number | null;
  royaltyReceiver: string;
  sellerHolds: boolean;
  approved: boolean;
  expired: boolean;
}

interface RawProject {
  kind: 'token' | 'collection';
  id: number;
  address: string;
  source: 'launched' | 'imported';
  creator: string;
  createdAt: string;
  templateVersion: number;
  /** sha256, hex. */
  codeHash: string;
  name: string;
  symbol: string;
  decimals: number;
  mutable: boolean;
  category: number;
  verified: boolean;
  royaltyBps: number;
  royaltyReceiver: string;
  info: {
    description: string;
    logoUrl: string;
    bannerUrl: string;
    website: string;
    twitter: string;
    telegram: string;
    discord: string;
  };
}

interface RawSale {
  id: number;
  listingId: number;
  collectionId: number;
  tokenId: string;
  seller: string;
  buyer: string;
  price: string;
  royalty: string;
  fee: string;
  soldAt: string;
}

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

type Query = Record<string, string | undefined>;

/**
 * Reads from the RustCore API, a read-only cache of the Launchpad's final state (up to about
 * two minutes behind). The chain stays the source of truth: callers fall back to it whenever
 * `ready()` says no or a request fails, and anything that moves funds is checked on chain.
 */
@Injectable({ providedIn: 'root' })
export class IndexerApi {
  private readonly networks = inject(NetworkStore);
  private readonly http = inject(API_FETCH);
  private readonly statuses = new Map<
    NetworkId,
    { at: number; status: Promise<IndexerStatus | null> }
  >();

  /** The API's base URL on the selected network; null when it has none. */
  baseUrl(network: NetworkId = this.networks.network()): string | null {
    return NETWORKS[network].apiUrl;
  }

  /**
   * The API's status when the app may read from it: there is one for the network, it indexes
   * this network's Launchpad and its data isn't stale. null = read the chain.
   */
  ready(network: NetworkId = this.networks.network()): Promise<IndexerStatus | null> {
    const cached = this.statuses.get(network);
    if (cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.status;
    const status = this.readStatus(network);
    this.statuses.set(network, { at: Date.now(), status });
    return status;
  }

  /** Forgets the cached status, e.g. after a request failed. */
  forget(network: NetworkId = this.networks.network()): void {
    this.statuses.delete(network);
  }

  /**
   * For a chain read that failed with `chainError`: the same data through `read`, when the API is
   * up for this network. Rethrows `chainError` when it isn't, or when `read` fails too.
   */
  async fallback<T>(
    what: string,
    chainError: unknown,
    read: () => Promise<T>,
  ): Promise<{ value: T; syncedAt: Date | null }> {
    const status = await this.ready();
    if (!status) throw chainError;
    try {
      const value = await read();
      console.warn(`[chain] ${what} unread, taken from the RustCore API:`, chainError);
      return { value, syncedAt: status.syncedAt };
    } catch (apiError) {
      this.forget();
      console.warn(`[api] ${what} unread too:`, apiError);
      throw chainError;
    }
  }

  /**
   * `chain()`, or when it fails the same data through `api()` (see `fallback`). For pages only:
   * a check before signing reads the chain alone.
   */
  async or<T>(what: string, chain: () => Promise<T>, api: () => Promise<T>): Promise<T> {
    return (await this.orWithSource(what, chain, api)).value;
  }

  /** As `or`, saying when the value came from the API (`syncedAt`, else null). */
  async orWithSource<T>(
    what: string,
    chain: () => Promise<T>,
    api: () => Promise<T>,
  ): Promise<{ value: T; fromApi: boolean; syncedAt: Date | null }> {
    try {
      return { value: await chain(), fromApi: false, syncedAt: null };
    } catch (err) {
      const { value, syncedAt } = await this.fallback(what, err, api);
      return { value, fromApi: true, syncedAt };
    }
  }

  /** The Launchpad's settings as of the latest round. */
  async launchpadSettings(): Promise<LaunchpadSettings> {
    return launchpadSettings(await this.get<RawLaunchpad>('/launchpad'));
  }

  /** Every presale, newest first. */
  async presales(): Promise<Presale[]> {
    return (await this.pages<RawPresale>('/presales', {})).map(presale);
  }

  /** One presale; with what it still owes its creator (Launchpad v1.8.0+). */
  async presale(id: bigint): Promise<{ presale: Presale; reclaimable: bigint }> {
    const raw = await this.get<RawPresale>(`/presales/${id}`);
    return { presale: presale(raw), reclaimable: BigInt(raw.reclaimable) };
  }

  /** What `address` has in a presale: zero and false when it never took part. */
  async presaleWallet(id: bigint, address: string): Promise<PresaleWallet> {
    return presaleWallet(await this.get<RawPresaleWallet>(`/presales/${id}/wallets/${address}`));
  }

  /** The presales `address` still has MAS in, newest first, with its contribution. */
  async contributions(address: string): Promise<{ presale: Presale; contribution: bigint }[]> {
    return (await this.pages<RawContribution>(`/owners/${address}/presales`, {})).map((c) => ({
      presale: presale(c.presale),
      contribution: BigInt(c.wallet.contribution),
    }));
  }

  /** A token's contract: supply, owner, template settings. */
  async token(address: string): Promise<TokenState & { codeHash: string }> {
    const raw = await this.get<RawToken>(`/tokens/${address}`);
    return { ...tokenState(raw), codeHash: raw.codeHash };
  }

  /** A token's holders, largest first. */
  async tokenHolders(address: string): Promise<Holder[]> {
    return (await this.pages<RawTokenBalance>(`/tokens/${address}/holders`, {})).map(holder);
  }

  /** A token's declared tokenomics; null when none. */
  async tokenomics(address: string): Promise<Tokenomics | null> {
    return tokenomics(await this.get<RawTokenomics>(`/tokens/${address}/tokenomics`));
  }

  /** `owner`'s balance of every token of the registry and of the fair launches it holds. */
  async ownerTokens(owner: string): Promise<Map<string, bigint>> {
    const raw = await this.pages<RawTokenBalance>(`/owners/${owner}/tokens`, {});
    return new Map(raw.map((b) => [b.token, BigInt(b.balance)]));
  }

  /** A collection's contract: owner, mint settings, whether its code can change. */
  async collectionContract(address: string): Promise<CollectionState & { codeHash: string }> {
    const raw = await this.get<RawCollectionContract>(`/collections/${address}/contract`);
    return { ...collectionState(raw), codeHash: raw.codeHash };
  }

  /** Every fair launch its admin didn't hide, newest first. */
  async fairLaunches(): Promise<Launch[]> {
    return (await this.pages<RawFairLaunch>('/fair-launches', {})).map(launch);
  }

  async fairLaunch(id: bigint): Promise<Launch> {
    return launch(await this.get<RawFairLaunch>(`/fair-launches/${id}`));
  }

  /** A launch's trades from index `from` (0 = the first), oldest first. */
  async fairTrades(id: bigint, from: bigint): Promise<Trade[]> {
    const raw = await this.pages<RawTrade>(`/fair-launches/${id}/trades`, {});
    return raw.filter((t) => BigInt(t.index) >= from).map(trade);
  }

  /**
   * Every token or collection of the registry, newest first, hidden ones left out; only those
   * `creator` launched or imported when given. `onPage` gets the list so far after each page.
   */
  async projects(
    kind: ProjectKind,
    creator?: string,
    onPage?: (projects: readonly Project[]) => void,
  ): Promise<Project[]> {
    const query = { kind: kind === KIND_TOKEN ? 'token' : 'collection', creator };
    const raw = await this.pages<RawProject>('/projects', query, (so_far) =>
      onPage?.(so_far.map(project)),
    );
    return raw.map(project);
  }

  /** One project by its contract address; null when the API doesn't serve it (hidden, unknown). */
  async project(address: string): Promise<Project | null> {
    try {
      return project(await this.get<RawProject>(`/projects/${address}`));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  }

  /** The seller's listings, newest first, with what the API knows of each. */
  async sellerListings(seller: string): Promise<IndexedListing[]> {
    return (await this.pages<RawListing>('/listings', { seller })).map((raw) => ({
      listing: listing(raw),
      sellerHolds: raw.sellerHolds,
      approved: raw.approved,
      expired: raw.expired,
    }));
  }

  /** null when the collection isn't indexed (unknown, hidden, removed or launched just now). */
  async collectionStats(address: string): Promise<IndexedStats | null> {
    try {
      const raw = await this.get<RawStats>(`/collections/${address}/stats`);
      return {
        nfts: raw.nfts,
        holders: raw.holders,
        listed: raw.listed,
        floorPrice: optionalBigint(raw.floorPrice),
        sales: raw.sales,
        volume: BigInt(raw.volume),
        lastPrice: optionalBigint(raw.lastPrice),
      };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  }

  /**
   * Every NFT of a collection with its holder, lowest id first. `onPage` gets the list so far
   * after each page, so a large collection can be shown while the rest arrives.
   */
  async collectionItems(
    address: string,
    onPage?: (items: readonly IndexedNft[]) => void,
  ): Promise<IndexedNft[]> {
    const raw = await this.pages<RawNft>(`/collections/${address}/items`, {}, (so_far) =>
      onPage?.(so_far.map(nft)),
    );
    return raw.map(nft);
  }

  /**
   * Prices of the collection's listings that can still be bought as far as the API knows (the
   * seller holds the NFT, the marketplace may move it, not expired), by token id.
   */
  async validListingPrices(collection: string): Promise<Map<bigint, bigint>> {
    const listings = await this.pages<Pick<RawListing, 'tokenId' | 'price'>>('/listings', {
      collection,
      validOnly: 'true',
      sort: 'price_asc',
    });
    const prices = new Map<bigint, bigint>();
    for (const l of listings) {
      const id = BigInt(l.tokenId);
      if (!prices.has(id)) prices.set(id, BigInt(l.price));
    }
    return prices;
  }

  /**
   * Every listing that can still be bought as far as the API knows (the seller holds the NFT,
   * the marketplace may move it, not expired), newest first.
   */
  async validListings(): Promise<Listing[]> {
    return (await this.pages<RawListing>('/listings', { validOnly: 'true' })).map(listing);
  }

  /** Every sale of one NFT, newest first. */
  async nftSales(collection: string, tokenId: bigint): Promise<Sale[]> {
    const query = { collection, tokenId: tokenId.toString() };
    return (await this.pages<RawSale>('/sales', query)).map(sale);
  }

  /** Every NFT the address holds in the registered collections. */
  async ownerNfts(owner: string): Promise<IndexedNft[]> {
    return (await this.pages<RawNft>(`/owners/${owner}/nfts`, {})).map(nft);
  }

  private async readStatus(network: NetworkId): Promise<IndexerStatus | null> {
    const { apiUrl, launchpadAddress } = NETWORKS[network];
    if (!apiUrl || !launchpadAddress) return null;
    try {
      const raw = await this.get<RawStatus>('/status', {}, network);
      if (raw.launchpad !== launchpadAddress || raw.stale) return null;
      return {
        syncedAt: raw.syncedAt ? new Date(raw.syncedAt) : null,
        intervalSeconds: raw.intervalSeconds,
        version: raw.version ?? null,
      };
    } catch (err) {
      console.warn('[api] unavailable, reading the chain:', err);
      return null;
    }
  }

  /** Follows `nextCursor` to the last page; one network for the whole walk. */
  private async pages<T>(
    path: string,
    query: Query,
    onPage?: (items: readonly T[]) => void,
  ): Promise<T[]> {
    const network = this.networks.network();
    const items: T[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.get<Page<T>>(
        path,
        { ...query, limit: String(API_PAGE_LIMIT), cursor },
        network,
      );
      items.push(...page.items);
      onPage?.(items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return items;
  }

  private async get<T>(
    path: string,
    query: Query = {},
    network: NetworkId = this.networks.network(),
  ): Promise<T> {
    const base = this.baseUrl(network);
    if (!base) throw new Error('No RustCore API on this network.');
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) params.set(key, value);
    const search = params.size ? `?${params}` : '';
    const url = `${base}/api/v1${path}${search}`;
    for (let attempt = 0; ; attempt++) {
      const response = await this.http(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429 && attempt < MAX_RETRIES) {
        await sleep(retryWait(response.headers.get('Retry-After')));
        continue;
      }
      if (!response.ok) throw new ApiError(response.status, await problemDetail(response));
      return (await response.json()) as T;
    }
  }
}

/**
 * A registry record as the chain gives it (names cleaned the same way). The API serves no hidden
 * project, so `hidden` is always false.
 */
function project(raw: RawProject): Project {
  return {
    kind: raw.kind === 'token' ? KIND_TOKEN : KIND_COLLECTION,
    id: BigInt(raw.id),
    address: raw.address,
    source: raw.source === 'imported' ? SOURCE_IMPORTED : SOURCE_LAUNCHED,
    creator: raw.creator,
    createdAt: Date.parse(raw.createdAt),
    templateVersion: raw.templateVersion,
    codeHash: fromHex(raw.codeHash),
    name: stripHidden(raw.name),
    symbol: stripHidden(raw.symbol),
    decimals: raw.decimals,
    mutable: raw.mutable,
    category: raw.category,
    verified: raw.verified,
    hidden: false,
    royaltyBps: raw.royaltyBps,
    royaltyReceiver: raw.royaltyReceiver,
    info: { ...raw.info, description: stripHidden(raw.info.description) },
  };
}

function nft(raw: RawNft): IndexedNft {
  return {
    collection: raw.collection,
    tokenId: BigInt(raw.tokenId),
    owner: raw.owner,
    listingId: raw.listingId === null || raw.listingId === undefined ? null : BigInt(raw.listingId),
    price: optionalBigint(raw.price),
  };
}

/** A listing as the chain gives it: times in ms since the epoch, 0 = never expires. */
function listing(raw: RawListing): Listing {
  return {
    id: BigInt(raw.id),
    collectionId: BigInt(raw.collectionId),
    collection: raw.collection,
    tokenId: BigInt(raw.tokenId),
    seller: raw.seller,
    price: BigInt(raw.price),
    createdAt: Date.parse(raw.createdAt),
    expiresAt: raw.expiresAt ? Date.parse(raw.expiresAt) : 0,
    feeBps: raw.feeBps,
    royaltyBps: raw.royaltyBps ?? null,
    royaltyReceiver: raw.royaltyReceiver,
  };
}

function sale(raw: RawSale): Sale {
  return {
    id: BigInt(raw.id),
    listingId: BigInt(raw.listingId),
    collectionId: BigInt(raw.collectionId),
    tokenId: BigInt(raw.tokenId),
    seller: raw.seller,
    buyer: raw.buyer,
    price: BigInt(raw.price),
    royalty: BigInt(raw.royalty),
    soldAt: Date.parse(raw.soldAt),
    fee: BigInt(raw.fee),
  };
}

function optionalBigint(value: string | null | undefined): bigint | null {
  return value === null || value === undefined ? null : BigInt(value);
}

/** Retry-After in seconds (the API's nginx may send none): 1 s by default, 5 s at most. */
export function retryWait(header: string | null): number {
  const seconds = Number(header);
  if (!header || !Number.isFinite(seconds) || seconds < 0) return 1_000;
  return Math.min(seconds * 1_000, MAX_RETRY_WAIT_MS);
}

async function problemDetail(response: Response): Promise<string> {
  try {
    const problem = (await response.json()) as { detail?: string; title?: string };
    return `RustCore API: ${problem.detail || problem.title || response.status}`;
  } catch {
    return `RustCore API: HTTP ${response.status}`;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
