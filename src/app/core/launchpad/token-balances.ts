import { Injectable, inject } from '@angular/core';
import { Args, JsonRpcPublicProvider } from '@massalabs/massa-web3';
import type { PoolQuote } from '../dusa/dusa-prices';
import { TOKEN_DECIMALS, launchPhase, spotPrice } from '../fairlaunch/curve';
import { Launch } from '../fairlaunch/records';
import { MAS_DECIMALS, MassaReader, READ_FINAL } from '../massa/massa-reader';
import { fromUnits } from '../utils/token-amount';
import { BALANCE_PREFIX } from './holders';
import { KIND_TOKEN, Project, SOURCE_IMPORTED } from './records';
import { TokenReader } from './token-reader';

/** Balance entries per get_datastore_entries request (the node caps the list of one request). */
export const BALANCES_BATCH = 100;

/**
 * A token's price in MAS and the MAS behind it: its Dusa pool's MAS reserve, or the MAS in its
 * bonding curve. Selling any amount can't bring in more than that MAS, so a balance is never
 * valued above it (audit 2026-12-12 UI-1: anyone can make a pool of a few nanoMAS at any price).
 */
export interface TokenPrice {
  /** MAS per whole token. */
  readonly mas: number;
  /** MAS in the pool or the curve the price comes from. */
  readonly depthMas: number;
  readonly source: 'pool' | 'curve';
}

/** A token of RustCore whose balance the dashboard reads (or MAS itself). */
export interface BalanceCandidate {
  /** 'token': in the Launchpad's registry; 'meme': a Fair launch memecoin; 'mas': MAS. */
  readonly kind: 'mas' | 'token' | 'meme';
  /** An existing contract its owner imported into the registry, not launched by RustCore. */
  readonly imported: boolean;
  readonly address: string;
  readonly name: string;
  readonly symbol: string;
  readonly logoUrl: string;
  readonly decimals: number;
  /** Hidden from the lists by the admin (a hidden memecoin's curve takes only sells). */
  readonly hidden: boolean;
  /** Its page in the app; null for MAS. */
  readonly link: readonly string[] | null;
  /** Its price while it trades on its bonding curve (a memecoin before Dusa). */
  readonly curvePrice: TokenPrice | null;
}

/** A candidate the wallet holds some of. */
export interface HeldToken extends BalanceCandidate {
  /** Smallest units. */
  readonly balance: bigint;
}

/** A held token with what it's worth. */
export interface ValuedToken extends HeldToken {
  /** The balance's value in USD; null without a price. */
  readonly usd: number | null;
  /**
   * Set when the balance at its price is worth more than the MAS behind that price: `usd` is
   * then that MAS (an upper bound), and this says where it sits.
   */
  readonly cappedBy: 'pool' | 'curve' | null;
}

/** MAS as a row of the balance list (its own logo, no page). */
export function masHolding(balance: bigint): HeldToken {
  return {
    kind: 'mas',
    imported: false,
    address: '',
    name: 'Massa',
    symbol: 'MAS',
    logoUrl: '',
    decimals: MAS_DECIMALS,
    hidden: false,
    link: null,
    curvePrice: null,
    balance,
  };
}

/** A Dusa pool's price, with the MAS in it. */
export function poolTokenPrice(pool: PoolQuote): TokenPrice {
  return { mas: pool.price, depthMas: fromUnits(pool.quoteReserve, MAS_DECIMALS), source: 'pool' };
}

/** A curve's price, with the MAS its sells can pay out. */
export function curveTokenPrice(launch: Launch): TokenPrice {
  return {
    mas: spotPrice(launch),
    depthMas: fromUnits(launch.masIn, MAS_DECIMALS),
    source: 'curve',
  };
}

/** The standard MRC20 balance key of `holder` (sc-standards balanceKey: 'BALANCE' + address). */
export function balanceKey(holder: string): Uint8Array {
  const address = new TextEncoder().encode(holder);
  const key = new Uint8Array(BALANCE_PREFIX.length + address.length);
  key.set(BALANCE_PREFIX);
  key.set(address, BALANCE_PREFIX.length);
  return key;
}

/** A balance entry's value (u256, little-endian); 0 when there is no entry or it isn't one. */
export function readBalance(value: Uint8Array | null): bigint {
  return entryBalance(value) ?? 0n;
}

/** A balance entry's value; null when there is no standard entry (missing, or not a u256). */
export function entryBalance(value: Uint8Array | null): bigint | null {
  return value && value.length === 32 ? new Args(value).nextU256() : null;
}

/**
 * Every token of RustCore: Fair launch memecoins first, then the tokens of the Launchpad's
 * registry, those it launched and those their owners imported (marked). Each address once.
 */
export function balanceCandidates(
  projects: readonly Project[],
  launches: readonly Launch[],
): BalanceCandidate[] {
  const seen = new Set<string>();
  const out: BalanceCandidate[] = [];
  const add = (candidate: BalanceCandidate) => {
    if (seen.has(candidate.address)) return;
    seen.add(candidate.address);
    out.push(candidate);
  };
  for (const launch of launches)
    add({
      kind: 'meme',
      imported: false,
      address: launch.token,
      name: launch.name,
      symbol: launch.symbol,
      logoUrl: launch.info.logoUrl,
      decimals: TOKEN_DECIMALS,
      hidden: launch.hidden,
      link: ['/launch', launch.id.toString()],
      // Until it moves to Dusa (graduated), the curve sets its price.
      curvePrice: launchPhase(launch) === 'graduated' ? null : curveTokenPrice(launch),
    });
  for (const project of projects)
    if (project.kind === KIND_TOKEN)
      add({
        kind: 'token',
        imported: project.source === SOURCE_IMPORTED,
        address: project.address,
        name: project.name,
        symbol: project.symbol,
        logoUrl: project.info.logoUrl,
        decimals: project.decimals,
        hidden: project.hidden,
        link: ['/tokens', project.address],
        curvePrice: null,
      });
  return out;
}

const byName = (a: BalanceCandidate, b: BalanceCandidate) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
  a.symbol.localeCompare(b.symbol, 'en', { sensitivity: 'base' });

/** The candidates with a balance above 0 (`balances` in the same order), by name. */
export function heldTokens(
  candidates: readonly BalanceCandidate[],
  balances: readonly bigint[],
): HeldToken[] {
  return candidates
    .map((candidate, i) => ({ ...candidate, balance: balances[i] ?? 0n }))
    .filter((token) => token.balance > 0n)
    .sort(byName);
}

/**
 * What each holding is worth in USD — MAS at `masUsd`, a token at its price in MAS (`prices`,
 * by address) times `masUsd`, never above the MAS behind that price — in the list's order: MAS
 * first, then the tokens with a value, largest first, then those without one, by name.
 */
export function valueTokens(
  holdings: readonly HeldToken[],
  prices: ReadonlyMap<string, TokenPrice>,
  masUsd: number | null,
): ValuedToken[] {
  const valued = holdings.map((holding): ValuedToken => {
    if (masUsd === null) return { ...holding, usd: null, cappedBy: null };
    if (holding.kind === 'mas')
      return {
        ...holding,
        usd: fromUnits(holding.balance, holding.decimals) * masUsd,
        cappedBy: null,
      };
    const price = prices.get(holding.address);
    if (!price) return { ...holding, usd: null, cappedBy: null };
    const inMas = fromUnits(holding.balance, holding.decimals) * price.mas;
    const capped = inMas > price.depthMas;
    return {
      ...holding,
      usd: (capped ? price.depthMas : inMas) * masUsd,
      cappedBy: capped ? price.source : null,
    };
  });
  return valued.sort((a, b) => {
    if (a.kind === 'mas' || b.kind === 'mas') return a.kind === 'mas' ? -1 : 1;
    if (a.usd !== null && b.usd !== null) return b.usd - a.usd || byName(a, b);
    if (a.usd !== null || b.usd !== null) return a.usd !== null ? -1 : 1;
    return byName(a, b);
  });
}

/** The sum of the values; null when none has one. */
export function totalUsd(rows: readonly ValuedToken[]): number | null {
  const values = rows.flatMap((row) => (row.usd === null ? [] : [row.usd]));
  return values.length ? values.reduce((sum, v) => sum + v, 0) : null;
}

/** Balances of one wallet in many tokens, read from their storage on the chain. */
@Injectable({ providedIn: 'root' })
export class TokenBalances {
  private readonly reader = inject(MassaReader);
  private readonly tokens = inject(TokenReader);

  /** `holder`'s MAS, nanoMAS. */
  async mas(holder: string): Promise<bigint> {
    const [entry] = await this.reader.provider().balanceOf([holder], READ_FINAL);
    return entry?.balance ?? 0n;
  }

  /**
   * `holder`'s balance in each token (smallest units, same order as `tokens`): the tokens'
   * standard balance entries, up to BALANCES_BATCH tokens per request. An imported token may
   * keep its balances its own way: without a standard entry, its `balanceOf` is asked (one token
   * at a time; a token that can't answer counts as 0).
   */
  async of(
    tokens: readonly { readonly address: string; readonly imported: boolean }[],
    holder: string,
  ): Promise<bigint[]> {
    const client = (this.reader.provider() as JsonRpcPublicProvider).client;
    const key = balanceKey(holder);
    const out: bigint[] = [];
    for (let i = 0; i < tokens.length; i += BALANCES_BATCH) {
      const batch = tokens.slice(i, i + BALANCES_BATCH);
      const entries = batch.map(({ address }) => ({ address, key }));
      const values = await client.getDatastoreEntries(entries, READ_FINAL);
      for (const [j, value] of values.entries()) {
        const balance = entryBalance(value);
        const token = batch[j];
        out.push(balance ?? (token.imported ? await this.askToken(token.address, holder) : 0n));
      }
    }
    return out;
  }

  private async askToken(token: string, holder: string): Promise<bigint> {
    try {
      return await this.tokens.balanceOf(token, holder);
    } catch (err) {
      console.warn(`[balances] ${token} balanceOf unread:`, err);
      return 0n;
    }
  }
}
