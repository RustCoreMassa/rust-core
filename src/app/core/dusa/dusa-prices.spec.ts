import { TestBed } from '@angular/core/testing';
import { Args } from '@massalabs/massa-web3';
import type { PublicProvider } from '@massalabs/massa-web3';
import { PUBLIC_PROVIDER_FACTORY } from '../massa/massa-reader';
import { ENABLED_NETWORKS, NetworkStore } from '../network/network-store';
import { NETWORKS } from '../network/networks';
import { ID_SHIFT, priceFromId } from './dusa';
import { DusaPrices, PoolQuote, bestPool, bestPrice } from './dusa-prices';

const pool = (price: number, baseReserve: bigint, quoteReserve: bigint): PoolQuote => ({
  price,
  baseReserve,
  quoteReserve,
});

describe('bestPrice', () => {
  it('takes the pool holding the most of the quote token', () => {
    expect(bestPrice([pool(1, 10n, 5n), pool(2, 10n, 50n), pool(3, 10n, 20n)])).toBe(2);
    expect(bestPool([pool(1, 10n, 5n), pool(2, 10n, 50n), pool(3, 10n, 20n)])).toEqual(
      pool(2, 10n, 50n),
    );
  });

  it('ignores pools empty on either side, and unusable prices', () => {
    expect(bestPrice([pool(9, 0n, 1_000n), pool(8, 1_000n, 0n), pool(1, 1n, 1n)])).toBe(1);
    expect(bestPrice([pool(Number.NaN, 5n, 5n), pool(Infinity, 5n, 5n), pool(0, 5n, 5n)])).toBe(
      null,
    );
    expect(bestPrice([])).toBeNull();
  });
});

describe('DusaPrices', () => {
  const dusa = NETWORKS.mainnet.dusa!;
  const usdc = dusa.usd!;
  const TOKEN = 'AS1token';
  const enc = new TextEncoder();

  /** A pair list as Factory.getAllLBPairs returns it. */
  const pairList = (...pairs: [number, string, boolean][]) => {
    const args = new Args();
    for (const [binStep, pair, blacklisted] of pairs)
      args.addU32(BigInt(binStep)).addString(pair).addBool(false).addBool(blacklisted);
    return args.serialize();
  };
  const pairInfo = (activeId: number, reserveX: bigint, reserveY: bigint) =>
    new Args().addU32(BigInt(activeId)).addU256(reserveX).addU256(reserveY).serialize();

  let reads: string[];

  function setup(chain: {
    pairs: Record<string, Uint8Array>;
    info: Record<string, Uint8Array>;
    tokenX: Record<string, string>;
  }) {
    reads = [];
    const provider = {
      readSC: async ({
        target,
        func,
        parameter,
      }: {
        target: string;
        func: string;
        parameter: Args;
      }) => {
        reads.push(`${target}.${func}`);
        if (func === 'getAllLBPairs') {
          const args = new Args(parameter.serialize());
          const key = `${args.nextString()}/${args.nextString()}`;
          return { value: chain.pairs[key] ?? new Uint8Array(), info: { error: '' } };
        }
        if (func === 'getPairInformation')
          return { value: chain.info[target], info: { error: '' } };
        return { value: new Uint8Array(), info: { error: 'unknown function' } };
      },
      readStorage: async (address: string) => [enc.encode(chain.tokenX[address])],
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: ENABLED_NETWORKS, useValue: ['mainnet', 'buildnet'] },
        { provide: PUBLIC_PROVIDER_FACTORY, useValue: () => provider as unknown as PublicProvider },
      ],
    });
    TestBed.inject(NetworkStore).select('mainnet');
    return TestBed.inject(DusaPrices);
  }

  it('prices MAS in USD from its deepest dollar pool, then keeps it for a minute', async () => {
    const id = ID_SHIFT - 7_148; // ≈ $0.000627, the mainnet price on 2026-12-11
    const prices = setup({
      pairs: {
        [`${dusa.wmas}/${usdc.token}`]: pairList(
          [20, 'AS1deep', false],
          [25, 'AS1thin', false],
          [50, 'AS1empty', false],
        ),
      },
      info: {
        AS1deep: pairInfo(id, 1_000_000_000_000n, 1_000_000_000n),
        AS1thin: pairInfo(ID_SHIFT, 1n, 1n),
        AS1empty: pairInfo(ID_SHIFT, 0n, 0n),
      },
      tokenX: { AS1deep: dusa.wmas, AS1thin: dusa.wmas, AS1empty: dusa.wmas },
    });
    const price = await prices.masUsd();
    expect(price).toBeCloseTo(priceFromId(id, 20, 9, usdc.decimals), 12);
    expect(price).toBeGreaterThan(0.0006);
    expect(price).toBeLessThan(0.00065);
    const count = reads.length;
    expect(await prices.masUsd()).toBe(price);
    expect(reads.length).toBe(count);
  });

  it('prices a token in MAS whichever side of the pair it sits on, skipping blacklisted pools', async () => {
    const prices = setup({
      pairs: {
        [`${TOKEN}/${dusa.wmas}`]: pairList([20, 'AS1x', false], [100, 'AS1blacklisted', true]),
      },
      // WMAS is X here: the token's price is the inverse of the bin's.
      info: { AS1x: pairInfo(ID_SHIFT + 1_000, 5_000_000_000n, 7_000_000_000n) },
      tokenX: { AS1x: dusa.wmas },
    });
    const pool = await prices.tokenMas(TOKEN, 9);
    expect(pool?.price).toBeCloseTo(1 / priceFromId(ID_SHIFT + 1_000, 20, 9, 9), 12);
    // The MAS in it is the pool's WMAS side (X here).
    expect(pool?.quoteReserve).toBe(5_000_000_000n);
    expect(pool?.baseReserve).toBe(7_000_000_000n);
    expect(reads).not.toContain('AS1blacklisted.getPairInformation');
  });

  it('has no price without a pool', async () => {
    const prices = setup({ pairs: {}, info: {}, tokenX: {} });
    expect(await prices.tokenMas(TOKEN, 9)).toBeNull();
    expect(await prices.masUsd()).toBeNull();
  });

  it('has no USD price where Dusa has no dollar token', async () => {
    const prices = setup({ pairs: {}, info: {}, tokenX: {} });
    TestBed.inject(NetworkStore).select('buildnet');
    expect(NETWORKS.buildnet.dusa?.usd).toBeNull();
    expect(await prices.masUsd()).toBeNull();
    expect(reads).toEqual([]);
  });
});
