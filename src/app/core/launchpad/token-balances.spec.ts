import { TestBed } from '@angular/core/testing';
import { Args } from '@massalabs/massa-web3';
import type { PublicProvider } from '@massalabs/massa-web3';
import { TOKEN_DECIMALS, spotPrice } from '../fairlaunch/curve';
import { Launch } from '../fairlaunch/records';
import { PUBLIC_PROVIDER_FACTORY } from '../massa/massa-reader';
import {
  EMPTY_INFO,
  KIND_COLLECTION,
  KIND_TOKEN,
  Project,
  ProjectKind,
  SOURCE_IMPORTED,
  SOURCE_LAUNCHED,
} from './records';
import {
  BALANCES_BATCH,
  HeldToken,
  TokenBalances,
  TokenPrice,
  balanceCandidates,
  balanceKey,
  curveTokenPrice,
  heldTokens,
  masHolding,
  poolTokenPrice,
  readBalance,
  totalUsd,
  valueTokens,
} from './token-balances';

const ALICE = 'AU126s93ZxbT4QUJcZYqsAxyMc3wv8nkHJYKYCtgQyEnZ8VGRM99P';

function project(
  address: string,
  name: string,
  options: { source?: number; kind?: ProjectKind; hidden?: boolean } = {},
): Project {
  return {
    kind: options.kind ?? KIND_TOKEN,
    id: 1n,
    address,
    source: options.source ?? SOURCE_LAUNCHED,
    creator: ALICE,
    createdAt: 0,
    templateVersion: 1,
    codeHash: new Uint8Array(),
    name,
    symbol: name.slice(0, 3).toUpperCase(),
    decimals: 6,
    mutable: false,
    category: 0,
    verified: false,
    hidden: options.hidden ?? false,
    royaltyBps: 0,
    royaltyReceiver: '',
    info: { ...EMPTY_INFO, logoUrl: `https://logo/${address}` },
  };
}

function launch(id: bigint, token: string, name: string, hidden = false, state = 0): Launch {
  return {
    id,
    token,
    creator: ALICE,
    createdAt: 0,
    name,
    symbol: name.toUpperCase(),
    templateVersion: 1,
    templateHash: new Uint8Array(),
    virtualMas: 30_000_000_000_000n,
    targetMas: 0n,
    tradeFeeBps: 100,
    graduationFeeBps: 200,
    sold: 0n,
    masIn: 0n,
    state,
    autoFee: 0n,
    pair: '',
    binStep: 0,
    graduatedAt: 0,
    hidden,
    info: EMPTY_INFO,
    trades: 0n,
    sellOutFrom: 0,
  };
}

const u256 = (value: bigint) => new Args().addU256(value).serialize();

describe('token balances', () => {
  it('builds the standard MRC20 balance key of a holder', () => {
    expect(new TextDecoder().decode(balanceKey(ALICE))).toBe(`BALANCE${ALICE}`);
  });

  it('reads a u256 balance entry, 0 when missing or malformed', () => {
    expect(readBalance(u256(1_234_567n))).toBe(1_234_567n);
    expect(readBalance(null)).toBe(0n);
    expect(readBalance(new Uint8Array(31))).toBe(0n);
  });

  it('lists memecoins, then the registry’s tokens, imports marked, without collections or repeats', () => {
    const candidates = balanceCandidates(
      [
        project('AS1launched', 'Launched'),
        project('AS1imported', 'Imported', { source: SOURCE_IMPORTED }),
        project('AS1collection', 'Collection', { kind: KIND_COLLECTION }),
        project('AS1meme', 'Same token as the meme'),
        project('AS1hidden', 'Hidden', { hidden: true }),
      ],
      [launch(7n, 'AS1meme', 'Crab', true)],
    );
    expect(candidates.map((c) => [c.address, c.imported])).toEqual([
      ['AS1meme', false],
      ['AS1launched', false],
      ['AS1imported', true],
      ['AS1hidden', false],
    ]);
    const curvePrice = curveTokenPrice(launch(7n, 'AS1meme', 'Crab'));
    expect(curvePrice.mas).toBeGreaterThan(0);
    expect(candidates[0]).toEqual({
      kind: 'meme',
      imported: false,
      address: 'AS1meme',
      name: 'Crab',
      symbol: 'CRAB',
      logoUrl: '',
      decimals: TOKEN_DECIMALS,
      hidden: true,
      link: ['/launch', '7'],
      curvePrice,
    });
    expect(candidates[1]).toEqual({
      kind: 'token',
      imported: false,
      address: 'AS1launched',
      name: 'Launched',
      symbol: 'LAU',
      logoUrl: 'https://logo/AS1launched',
      decimals: 6,
      hidden: false,
      link: ['/tokens', 'AS1launched'],
      curvePrice: null,
    });
    expect(candidates[2]).toMatchObject({ kind: 'token', link: ['/tokens', 'AS1imported'] });
    expect(candidates[3].hidden).toBe(true);
  });

  it('prices a memecoin by its curve until it has moved to Dusa', () => {
    const [onCurve, moving, onDusa] = balanceCandidates(
      [],
      [
        launch(1n, 'AS1a', 'A', false, 0),
        launch(2n, 'AS1b', 'B', false, 1),
        launch(3n, 'AS1c', 'C', false, 2),
      ],
    );
    expect(onCurve.curvePrice?.mas).toBeGreaterThan(0);
    expect(moving.curvePrice?.mas).toBeGreaterThan(0);
    expect(onDusa.curvePrice).toBeNull();
  });

  it('gives a curve price the MAS its sells can pay, a pool price the MAS in the pool', () => {
    const traded = {
      ...launch(1n, 'AS1a', 'A'),
      sold: 5_000_000_000_000_000n,
      masIn: 7_250_000_000n,
    };
    expect(curveTokenPrice(traded)).toEqual({
      mas: spotPrice(traded),
      depthMas: 7.25,
      source: 'curve',
    });
    expect(poolTokenPrice({ price: 0.5, baseReserve: 10n, quoteReserve: 1_500_000_000n })).toEqual({
      mas: 0.5,
      depthMas: 1.5,
      source: 'pool',
    });
  });

  it('keeps the tokens held, by name', () => {
    const candidates = balanceCandidates(
      [project('AS1b', 'beta'), project('AS1a', 'Alpha'), project('AS1z', 'Zero')],
      [launch(1n, 'AS1c', 'Gamma')],
    );
    const held = heldTokens(candidates, [5n, 2n, 3n, 0n]);
    expect(held.map((t) => [t.name, t.balance])).toEqual([
      ['Alpha', 3n],
      ['beta', 2n],
      ['Gamma', 5n],
    ]);
  });

  describe('valueTokens', () => {
    const token = (address: string, name: string, balance: bigint, decimals = 6): HeldToken => ({
      ...balanceCandidates([project(address, name)], [])[0],
      decimals,
      balance,
    });
    const mas = masHolding(2_000_000_000_000n); // 2 000 MAS
    const deep = (mas: number): TokenPrice => ({ mas, depthMas: 1e12, source: 'pool' });

    it('values MAS and the priced tokens, and puts MAS first, then by value, then by name', () => {
      const rows = valueTokens(
        [
          token('AS1z', 'Zeta', 5_000_000n), // 5 tokens, no price
          token('AS1b', 'Beta', 1_000_000n), // 1 token × 3 MAS
          token('AS1a', 'Alpha', 1_000_000n), // no price
          mas,
          token('AS1c', 'Gamma', 10_000_000n), // 10 tokens × 0.5 MAS
        ],
        new Map([
          ['AS1b', deep(3)],
          ['AS1c', deep(0.5)],
        ]),
        0.002,
      );
      expect(rows.map((r) => r.symbol)).toEqual(['MAS', 'GAM', 'BET', 'ALP', 'ZET']);
      expect(rows[0].usd).toBeCloseTo(4, 10);
      expect(rows[1].usd).toBeCloseTo(0.01, 10);
      expect(rows[2].usd).toBeCloseTo(0.006, 10);
      expect([rows[3].usd, rows[4].usd]).toEqual([null, null]);
      expect(rows.map((r) => r.cappedBy)).toEqual([null, null, null, null, null]);
      expect(totalUsd(rows)).toBeCloseTo(4.016, 10);
    });

    it('never values a balance above the MAS behind its price (audit UI-1)', () => {
      const rows = valueTokens(
        [
          token('AS1bait', 'Bait', 1_000_000_000n), // 1 000 tokens × 1 000 000 MAS, pool of 0.000001 MAS
          token('AS1meme', 'Meme', 10_000_000n), // 10 tokens × 2 MAS, curve of 15 MAS
          token('AS1fair', 'Fair', 1_000_000n), // 1 token × 4 MAS, pool of exactly 4 MAS
        ],
        new Map<string, TokenPrice>([
          ['AS1bait', { mas: 1_000_000, depthMas: 0.000001, source: 'pool' }],
          ['AS1meme', { mas: 2, depthMas: 15, source: 'curve' }],
          ['AS1fair', { mas: 4, depthMas: 4, source: 'pool' }],
        ]),
        0.5,
      );
      expect(rows.map((r) => [r.symbol, r.cappedBy])).toEqual([
        ['MEM', 'curve'],
        ['FAI', null],
        ['BAI', 'pool'],
      ]);
      expect(rows[0].usd).toBeCloseTo(7.5, 10);
      expect(rows[1].usd).toBeCloseTo(2, 10);
      expect(rows[2].usd).toBeCloseTo(0.0000005, 12);
    });

    it('has no values without the MAS price', () => {
      const rows = valueTokens(
        [token('AS1b', 'Beta', 1_000_000n), mas],
        new Map([['AS1b', deep(3)]]),
        null,
      );
      expect(rows.map((r) => [r.symbol, r.usd])).toEqual([
        ['MAS', null],
        ['BET', null],
      ]);
      expect(totalUsd(rows)).toBeNull();
    });

    it('shows MAS as its own row', () => {
      expect(mas).toMatchObject({ kind: 'mas', symbol: 'MAS', decimals: 9, link: null });
    });
  });

  describe('TokenBalances', () => {
    const getDatastoreEntries = vi.fn(
      async (entries: { address: string; key: Uint8Array }[], final: boolean) => {
        expect(final).toBe(false);
        return entries.map(({ address, key }) => {
          expect(new TextDecoder().decode(key)).toBe(`BALANCE${ALICE}`);
          const n = Number(address.slice(4));
          return n % 2 ? u256(BigInt(n)) : null;
        });
      },
    );

    /** balanceOf of an imported token: 'AS1odd…' answers 70, 'AS1broken' fails. */
    const readSC = vi.fn(
      async ({ target, func, parameter }: { target: string; func: string; parameter: Args }) => {
        expect(func).toBe('balanceOf');
        expect(new Args(parameter.serialize()).nextString()).toBe(ALICE);
        if (target === 'AS1broken')
          return { value: new Uint8Array(), info: { error: 'no such function' } };
        return { value: u256(70n), info: { error: '' } };
      },
    );

    beforeEach(() => {
      getDatastoreEntries.mockClear();
      readSC.mockClear();
      TestBed.configureTestingModule({
        providers: [
          {
            provide: PUBLIC_PROVIDER_FACTORY,
            useValue: () =>
              ({
                client: { getDatastoreEntries },
                readSC,
                balanceOf: async (addresses: string[], final: boolean) => {
                  expect(final).toBe(false);
                  return addresses.map((address) => ({ address, balance: 1_885_140_000_000n }));
                },
              }) as unknown as PublicProvider,
          },
        ],
      });
    });

    it('reads every balance in batches, in the order of the tokens', async () => {
      const tokens = Array.from({ length: BALANCES_BATCH * 2 + 5 }, (_, i) => ({
        address: `AS1t${i}`,
        imported: false,
      }));
      const balances = await TestBed.inject(TokenBalances).of(tokens, ALICE);
      expect(getDatastoreEntries).toHaveBeenCalledTimes(3);
      expect(getDatastoreEntries.mock.calls.map(([entries]) => entries.length)).toEqual([
        BALANCES_BATCH,
        BALANCES_BATCH,
        5,
      ]);
      expect(balances).toHaveLength(tokens.length);
      expect(balances[0]).toBe(0n);
      expect(balances[1]).toBe(1n);
      expect(balances[BALANCES_BATCH * 2 + 3]).toBe(BigInt(BALANCES_BATCH * 2 + 3));
      expect(readSC).not.toHaveBeenCalled(); // launched tokens: a missing entry is 0
    });

    it('asks an imported token without a standard entry for its balanceOf', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const balances = await TestBed.inject(TokenBalances).of(
        [
          { address: 'AS1t3', imported: true }, // has an entry: 3
          { address: 'AS1t4', imported: true }, // no entry: balanceOf → 70
          { address: 'AS1broken', imported: true }, // no entry, balanceOf fails: 0
          { address: 'AS1t6', imported: false }, // no entry, launched: 0
        ],
        ALICE,
      );
      expect(balances).toEqual([3n, 70n, 0n, 0n]);
      expect(readSC.mock.calls.map(([call]) => call.target)).toEqual(['AS1t4', 'AS1broken']);
    });

    it("reads the holder's MAS in nanoMAS", async () => {
      expect(await TestBed.inject(TokenBalances).mas(ALICE)).toBe(1_885_140_000_000n);
    });

    it('sends no request without tokens', async () => {
      expect(await TestBed.inject(TokenBalances).of([], ALICE)).toEqual([]);
      expect(getDatastoreEntries).not.toHaveBeenCalled();
    });
  });
});
