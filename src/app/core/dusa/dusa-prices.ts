import { Injectable, computed, inject } from '@angular/core';
import { Args } from '@massalabs/massa-web3';
import { MassaReader, READ_FINAL } from '../massa/massa-reader';
import { NetworkStore } from '../network/network-store';
import { WMAS_DECIMALS, priceFromId, readPairList, readPairState } from './dusa';

/** One V2 pool of a pair, seen from its base token. */
export interface PoolQuote {
  /** Quote tokens per whole base token, at the pool's active bin. */
  readonly price: number;
  /** In the pool now, smallest units. */
  readonly baseReserve: bigint;
  readonly quoteReserve: bigint;
}

/** How long the MAS price is kept before it's read again. */
export const MAS_PRICE_TTL_MS = 60_000;

/**
 * The pool holding the most of the quote token, among pools with liquidity on both sides; null
 * when there is none. A pool empty on one side can sit at any price (anyone can create one), so
 * it never sets a value.
 */
export function bestPool(pools: readonly PoolQuote[]): PoolQuote | null {
  let best: PoolQuote | null = null;
  for (const pool of pools) {
    if (pool.baseReserve <= 0n || pool.quoteReserve <= 0n) continue;
    if (!(pool.price > 0) || !Number.isFinite(pool.price)) continue;
    if (!best || pool.quoteReserve > best.quoteReserve) best = pool;
  }
  return best;
}

/** bestPool's price; null without one. */
export function bestPrice(pools: readonly PoolQuote[]): number | null {
  return bestPool(pools)?.price ?? null;
}

const TOKEN_X = new TextEncoder().encode('TOKEN_X');

/**
 * Prices from Dusa's V2 pools (the Factory's pairs: the legacy pools' prices are stale), read
 * from the chain on the network selected in the app: a token in MAS from its TOKEN/WMAS pools,
 * MAS in USD from its pools with the network's dollar token.
 */
@Injectable({ providedIn: 'root' })
export class DusaPrices {
  private readonly reader = inject(MassaReader);
  private readonly networks = inject(NetworkStore);
  private readonly dusa = computed(() => this.networks.config().dusa);
  private masUsdCache: { network: string; at: number; price: Promise<number | null> } | null = null;

  /** USD per MAS; null where Dusa has no dollar pool with liquidity. Kept MAS_PRICE_TTL_MS. */
  masUsd(): Promise<number | null> {
    const dusa = this.dusa();
    if (!dusa?.usd) return Promise.resolve(null);
    const network = this.networks.network();
    const cached = this.masUsdCache;
    if (cached && cached.network === network && Date.now() - cached.at < MAS_PRICE_TTL_MS)
      return cached.price;
    const price = this.quotes(dusa.wmas, WMAS_DECIMALS, dusa.usd.token, dusa.usd.decimals).then(
      bestPrice,
    );
    this.masUsdCache = { network, at: Date.now(), price };
    // A failed read isn't kept: the next call tries again.
    price.catch(() => {
      if (this.masUsdCache?.price === price) this.masUsdCache = null;
    });
    return price;
  }

  /**
   * The token's deepest MAS pool (its price: MAS per whole token; its quote reserve: the MAS in
   * it, smallest units); null without a pool with liquidity.
   */
  async tokenMas(token: string, decimals: number): Promise<PoolQuote | null> {
    const dusa = this.dusa();
    if (!dusa) return null;
    return bestPool(await this.quotes(token, decimals, dusa.wmas, WMAS_DECIMALS));
  }

  /** Every V2 pool of base/quote (blacklisted ones left out), one at a time. */
  private async quotes(
    base: string,
    baseDecimals: number,
    quote: string,
    quoteDecimals: number,
  ): Promise<PoolQuote[]> {
    const factory = this.dusa()!.factory;
    const pairs = readPairList(
      await this.read(factory, 'getAllLBPairs', new Args().addString(base).addString(quote)),
    ).filter((p) => !p.blacklisted);
    const out: PoolQuote[] = [];
    for (const info of pairs) {
      const [state, [x]] = await Promise.all([
        this.read(info.pair, 'getPairInformation', new Args()).then(readPairState),
        this.reader.provider().readStorage(info.pair, [TOKEN_X], READ_FINAL),
      ]);
      // getAllLBPairs sorts the two tokens: the base may be either X or Y.
      const baseIsX = !x || new TextDecoder().decode(x) === base;
      out.push(
        baseIsX
          ? {
              price: priceFromId(state.activeId, info.binStep, baseDecimals, quoteDecimals),
              baseReserve: state.reserveX,
              quoteReserve: state.reserveY,
            }
          : {
              price: 1 / priceFromId(state.activeId, info.binStep, quoteDecimals, baseDecimals),
              baseReserve: state.reserveY,
              quoteReserve: state.reserveX,
            },
      );
    }
    return out;
  }

  private async read(target: string, func: string, parameter: Args): Promise<Uint8Array> {
    const result = await this.reader.provider().readSC({ target, func, parameter });
    if (result.info.error) throw new Error(result.info.error);
    return result.value;
  }
}
