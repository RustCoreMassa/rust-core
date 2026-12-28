import { TestBed } from '@angular/core/testing';
import { ENABLED_NETWORKS, NetworkStore } from '../network/network-store';
import { NETWORKS } from '../network/networks';
import { LOCAL_STORE, memoryStore } from '../platform/storage';
import {
  KIND_COLLECTION,
  KIND_TOKEN,
  SOURCE_IMPORTED,
  SOURCE_LAUNCHED,
} from '../launchpad/records';
import { API_FETCH, ApiError, IndexerApi, retryWait } from './indexer-api';

const BASE = 'https://api.rustcoremassa.com/api/v1';
const COLLECTION = 'AS125HSzXL9sphoniiqezuYKX3mGNuuS19yLQKvaJUGyEkfALpVTB';
const OWNER = 'AU126s93ZxbT4QUJcZYqsAxyMc3wv8nkHJYKYCtgQyEnZ8VGRM99P';

function status(overrides: Record<string, unknown> = {}) {
  return {
    rpcUrl: 'https://mainnet.massa.net/api/v2',
    launchpad: NETWORKS.mainnet.launchpadAddress,
    version: '1.4.0',
    syncedAt: '2026-11-02T16:04:30.470726Z',
    intervalSeconds: 60,
    stale: false,
    steps: [],
    ...overrides,
  };
}

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

/** Answers by URL; every URL asked is recorded. */
function setup(answer: (url: URL) => Response | Promise<Response>, network = 'mainnet') {
  const asked: URL[] = [];
  const http = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    asked.push(url);
    return answer(url);
  });
  const store = memoryStore();
  store.setItem('launchpad.network', network);
  TestBed.configureTestingModule({
    providers: [
      { provide: LOCAL_STORE, useValue: store },
      { provide: ENABLED_NETWORKS, useValue: ['mainnet', 'buildnet'] },
      { provide: API_FETCH, useValue: http },
    ],
  });
  return { api: TestBed.inject(IndexerApi), networks: TestBed.inject(NetworkStore), asked, http };
}

describe('IndexerApi', () => {
  it('is ready when it indexes this network’s Launchpad and isn’t stale', async () => {
    const { api, http } = setup(() => json(status()));
    const ready = await api.ready();
    expect(ready).toEqual({
      syncedAt: new Date('2026-11-02T16:04:30.470726Z'),
      intervalSeconds: 60,
      version: '1.4.0',
    });
    await api.ready();
    expect(http).toHaveBeenCalledTimes(1); // cached
  });

  it('is not ready for another Launchpad, stale data, an error or no API', async () => {
    expect(await setup(() => json(status({ launchpad: 'AS1other' }))).api.ready()).toBeNull();
    TestBed.resetTestingModule();
    expect(await setup(() => json(status({ stale: true }))).api.ready()).toBeNull();
    TestBed.resetTestingModule();
    expect(await setup(() => new Response('', { status: 502 })).api.ready()).toBeNull();
    TestBed.resetTestingModule();
    const down = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await down.api.ready()).toBeNull();
    TestBed.resetTestingModule();
    const buildnet = setup(() => json(status()), 'buildnet');
    expect(NETWORKS.buildnet.apiUrl).toBeNull();
    expect(await buildnet.api.ready()).toBeNull();
    expect(buildnet.http).not.toHaveBeenCalled();
  });

  it('asks again after forget()', async () => {
    const { api, http } = setup(() => json(status()));
    await api.ready();
    api.forget();
    await api.ready();
    expect(http).toHaveBeenCalledTimes(2);
  });

  it('follows the cursor to the last page and converts big numbers', async () => {
    const { api, asked } = setup((url) =>
      url.searchParams.get('cursor')
        ? json({
            items: [
              { collection: COLLECTION, tokenId: '3', owner: OWNER, listingId: null, price: null },
            ],
            nextCursor: null,
          })
        : json({
            items: [
              {
                collection: COLLECTION,
                tokenId: '1',
                owner: OWNER,
                listingId: 7,
                price: '5000000000',
              },
              {
                collection: COLLECTION,
                tokenId:
                  '115792089237316195423570985008687907853269984665640564039457584007913129639935',
                owner: OWNER,
                listingId: null,
                price: null,
              },
            ],
            nextCursor: 'Mg',
          }),
    );
    const partial: number[] = [];
    const items = await api.collectionItems(COLLECTION, (so_far) => partial.push(so_far.length));
    expect(partial).toEqual([2, 3]);
    expect(items.map((i) => i.tokenId)).toEqual([1n, 2n ** 256n - 1n, 3n]);
    expect(items[0]).toEqual({
      collection: COLLECTION,
      tokenId: 1n,
      owner: OWNER,
      listingId: 7n,
      price: 5_000_000_000n,
    });
    expect(asked.map((u) => u.href)).toEqual([
      `${BASE}/collections/${COLLECTION}/items?limit=200`,
      `${BASE}/collections/${COLLECTION}/items?limit=200&cursor=Mg`,
    ]);
  });

  it('reads valid listing prices, cheapest per NFT', async () => {
    const { api, asked } = setup(() =>
      json({
        items: [
          { tokenId: '4', price: '1000000000' },
          { tokenId: '9', price: '2000000000' },
        ],
        nextCursor: null,
      }),
    );
    const prices = await api.validListingPrices(COLLECTION);
    expect([...prices]).toEqual([
      [4n, 1_000_000_000n],
      [9n, 2_000_000_000n],
    ]);
    expect(asked[0].searchParams.get('validOnly')).toBe('true');
    expect(asked[0].searchParams.get('collection')).toBe(COLLECTION);
  });

  it('reads the valid listings as the chain gives them', async () => {
    const { api, asked } = setup(() =>
      json({
        items: [
          {
            id: 12,
            collectionId: 3,
            collection: COLLECTION,
            tokenId: '7',
            seller: OWNER,
            price: '2500000000',
            createdAt: '2026-11-02T16:04:30.470Z',
            expiresAt: null,
            feeBps: 70,
            royaltyBps: 500,
            royaltyReceiver: OWNER,
            sellerHolds: true,
            expired: false,
          },
          {
            id: 4,
            collectionId: 3,
            collection: COLLECTION,
            tokenId: '1',
            seller: OWNER,
            price: '1000000000',
            createdAt: '2026-10-19T09:59:29Z',
            expiresAt: '2027-01-01T00:00:00Z',
            feeBps: 100,
            royaltyBps: null,
            royaltyReceiver: '',
            sellerHolds: true,
            expired: false,
          },
        ],
        nextCursor: null,
      }),
    );
    expect(await api.validListings()).toEqual([
      {
        id: 12n,
        collectionId: 3n,
        collection: COLLECTION,
        tokenId: 7n,
        seller: OWNER,
        price: 2_500_000_000n,
        createdAt: Date.UTC(2026, 10, 2, 16, 4, 30, 470),
        expiresAt: 0,
        feeBps: 70,
        royaltyBps: 500,
        royaltyReceiver: OWNER,
      },
      {
        id: 4n,
        collectionId: 3n,
        collection: COLLECTION,
        tokenId: 1n,
        seller: OWNER,
        price: 1_000_000_000n,
        createdAt: Date.UTC(2026, 9, 19, 9, 59, 29),
        expiresAt: Date.UTC(2027, 0, 1),
        feeBps: 100,
        royaltyBps: null,
        royaltyReceiver: '',
      },
    ]);
    expect(asked[0].href).toBe(`${BASE}/listings?validOnly=true&limit=200`);
  });

  it('reads the sales of one NFT', async () => {
    const buyer = 'AU12BqZEQ6sByhRLyEuf0YbQmKF6Ckmwd8hkQRzA3LrkuCtiRL8zU';
    const { api, asked } = setup(() =>
      json({
        items: [
          {
            id: 9,
            listingId: 12,
            collectionId: 3,
            collection: COLLECTION,
            tokenId: '7',
            seller: OWNER,
            buyer,
            price: '2500000000',
            royalty: '125000000',
            fee: '17500000',
            soldAt: '2026-11-03T08:00:00Z',
          },
        ],
        nextCursor: null,
      }),
    );
    expect(await api.nftSales(COLLECTION, 7n)).toEqual([
      {
        id: 9n,
        listingId: 12n,
        collectionId: 3n,
        tokenId: 7n,
        seller: OWNER,
        buyer,
        price: 2_500_000_000n,
        royalty: 125_000_000n,
        soldAt: Date.UTC(2026, 10, 3, 8),
        fee: 17_500_000n,
      },
    ]);
    expect(asked[0].href).toBe(`${BASE}/sales?collection=${COLLECTION}&tokenId=7&limit=200`);
  });

  it('gives null stats for a collection it doesn’t index, and throws other errors', async () => {
    const problem = (status: number, detail: string) =>
      json({ type: 'about:blank', title: 'x', status, detail }, { status });
    const { api } = setup((url) =>
      url.pathname.includes(COLLECTION) ? problem(404, 'not found') : problem(400, 'bad address'),
    );
    expect(await api.collectionStats(COLLECTION)).toBeNull();
    const error = await api.collectionStats('AS1bad').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.message).toBe('RustCore API: bad address');
  });

  it('converts stats', async () => {
    const { api } = setup(() =>
      json({
        address: COLLECTION,
        nfts: 1000,
        holders: 421,
        listed: 3,
        floorPrice: '700000000000',
        sales: 2,
        volume: '1500000000000',
        lastPrice: null,
      }),
    );
    expect(await api.collectionStats(COLLECTION)).toEqual({
      nfts: 1000,
      holders: 421,
      listed: 3,
      floorPrice: 700_000_000_000n,
      sales: 2,
      volume: 1_500_000_000_000n,
      lastPrice: null,
    });
  });

  describe('registry', () => {
    const raw = {
      kind: 'collection',
      id: 2,
      address: COLLECTION,
      source: 'launched',
      creator: OWNER,
      createdAt: '2026-10-24T09:12:00Z',
      templateVersion: 2,
      codeHash: 'cf86ab00ff',
      name: 'Core\u200b Keepers',
      symbol: 'CKEEP',
      decimals: 0,
      mutable: false,
      category: 3,
      categoryName: 'Membership',
      verified: true,
      royaltyBps: 500,
      royaltyReceiver: OWNER,
      info: {
        description: 'Members\u202e only',
        logoUrl: 'ipfs://logo',
        bannerUrl: 'ipfs://banner',
        website: 'https://rustcore.massa.network',
        twitter: '',
        telegram: '',
        discord: '',
      },
    };

    it('reads projects as the chain gives them, filtered by kind and creator', async () => {
      const { api, asked } = setup(() => json({ items: [raw], nextCursor: null }));
      const [project] = await api.projects(KIND_COLLECTION, OWNER);
      expect(project).toEqual({
        kind: KIND_COLLECTION,
        id: 2n,
        address: COLLECTION,
        source: SOURCE_LAUNCHED,
        creator: OWNER,
        createdAt: Date.UTC(2026, 9, 24, 9, 12),
        templateVersion: 2,
        codeHash: new Uint8Array([0xcf, 0x86, 0xab, 0x00, 0xff]),
        name: 'Core Keepers',
        symbol: 'CKEEP',
        decimals: 0,
        mutable: false,
        category: 3,
        verified: true,
        hidden: false,
        royaltyBps: 500,
        royaltyReceiver: OWNER,
        info: {
          description: 'Members only',
          logoUrl: 'ipfs://logo',
          bannerUrl: 'ipfs://banner',
          website: 'https://rustcore.massa.network',
          twitter: '',
          telegram: '',
          discord: '',
        },
      });
      expect(asked[0].href).toBe(`${BASE}/projects?kind=collection&creator=${OWNER}&limit=200`);
    });

    it('lists tokens without a creator filter, imports marked', async () => {
      const token = { ...raw, kind: 'token', source: 'imported', decimals: 9 };
      const { api, asked } = setup(() => json({ items: [token], nextCursor: null }));
      const [project] = await api.projects(KIND_TOKEN);
      expect(project).toMatchObject({ kind: KIND_TOKEN, source: SOURCE_IMPORTED, decimals: 9 });
      expect(asked[0].href).toBe(`${BASE}/projects?kind=token&limit=200`);
    });

    it('reads one project, null when the API doesn’t serve it', async () => {
      const found = setup(() => json(raw));
      expect((await found.api.project(COLLECTION))?.id).toBe(2n);
      expect(found.asked[0].href).toBe(`${BASE}/projects/${COLLECTION}`);
      TestBed.resetTestingModule();
      const missing = setup(() => json({ status: 404, detail: 'No token' }, { status: 404 }));
      expect(await missing.api.project(COLLECTION)).toBeNull();
    });
  });

  it('reads a seller’s listings with what the API knows of them', async () => {
    const { api, asked } = setup(() =>
      json({
        items: [
          {
            id: 12,
            collectionId: 3,
            collection: COLLECTION,
            tokenId: '7',
            seller: OWNER,
            price: '2500000000',
            createdAt: '2026-11-02T16:04:30.470Z',
            expiresAt: null,
            feeBps: 70,
            royaltyBps: 500,
            royaltyReceiver: OWNER,
            sellerHolds: false,
            expired: true,
          },
        ],
        nextCursor: null,
      }),
    );
    const [item] = await api.sellerListings(OWNER);
    expect(item.sellerHolds).toBe(false);
    expect(item.expired).toBe(true);
    expect(item.listing).toMatchObject({ id: 12n, tokenId: 7n, price: 2_500_000_000n });
    expect(asked[0].href).toBe(`${BASE}/listings?seller=${OWNER}&limit=200`);
  });

  describe('fallback', () => {
    const chainError = new TypeError('chain down');
    beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));

    it('gives what the API read and when it synced', async () => {
      const { api } = setup(() => json(status()));
      expect(await api.fallback('x', chainError, async () => 42)).toEqual({
        value: 42,
        syncedAt: new Date('2026-11-02T16:04:30.470726Z'),
      });
    });

    it('throws the chain’s error when the API isn’t ready, without reading it', async () => {
      const { api } = setup(() => json(status({ stale: true })));
      const read = vi.fn(async () => 42);
      await expect(api.fallback('x', chainError, read)).rejects.toBe(chainError);
      expect(read).not.toHaveBeenCalled();
    });

    it('throws the chain’s error when the API read fails, and asks its status again next time', async () => {
      const { api, http } = setup(() => json(status()));
      const read = async () => {
        throw new ApiError(500, 'boom');
      };
      await expect(api.fallback('x', chainError, read)).rejects.toBe(chainError);
      await api.ready();
      expect(http).toHaveBeenCalledTimes(2); // the status was forgotten
    });
  });

  describe('what the app falls back on', () => {
    const TOKEN = 'AS1cd1fwoRxaCBUsXfMbiBu3LbqN4VrpXtk3Nfqd7a8qAqzqnLXv';
    const presaleJson = {
      id: 3,
      tokenId: 7,
      token: TOKEN,
      creator: OWNER,
      tokensForSale: '1000000000000',
      rate: '1000000',
      softCap: '1000000000',
      hardCap: '2000000000',
      minBuy: '100000000',
      maxBuy: '2000000000',
      start: '2026-11-04T10:00:00Z',
      end: '2026-11-05T10:00:00Z',
      raised: '2000000000',
      contributors: 1,
      status: 'success',
      withdrawn: false,
      feeBps: 200,
      whitelist: true,
      publicFrom: null,
      whitelisted: 2,
      vestFirstBps: 2500,
      vestCycleMs: 86_400_000,
      vestCycleBps: 2500,
      finalizedAt: '2026-11-04T12:00:00Z',
      reclaimable: '500',
    };
    const walletJson = {
      presaleId: 3,
      address: OWNER,
      contribution: '2000000000',
      claimed: '500000000000',
      whitelisted: true,
    };

    it('maps a presale onto the chain’s record, “none” times to 0', async () => {
      const { api } = setup(() => json(presaleJson));
      const { presale, reclaimable } = await api.presale(3n);
      expect(presale).toMatchObject({
        id: 3n,
        tokenId: 7n,
        status: 1,
        start: Date.parse('2026-11-04T10:00:00Z'),
        publicFrom: 0,
        finalizedAt: Date.parse('2026-11-04T12:00:00Z'),
        vestFirstBps: 2500,
        hardCap: 2_000_000_000n,
      });
      expect(reclaimable).toBe(500n);
    });

    it('reads a wallet’s share of a presale and the presales it has MAS in', async () => {
      const { api, asked } = setup((url) =>
        url.pathname.endsWith(`/wallets/${OWNER}`)
          ? json(walletJson)
          : json({ items: [{ presale: presaleJson, wallet: walletJson }], nextCursor: null }),
      );
      expect(await api.presaleWallet(3n, OWNER)).toEqual({
        contribution: 2_000_000_000n,
        claimed: 500_000_000_000n,
        whitelisted: true,
      });
      const [mine] = await api.contributions(OWNER);
      expect(mine.presale.id).toBe(3n);
      expect(mine.contribution).toBe(2_000_000_000n);
      expect(asked.map((u) => u.pathname)).toEqual([
        `/api/v1/presales/3/wallets/${OWNER}`,
        `/api/v1/owners/${OWNER}/presales`,
      ]);
    });

    it('reads a token’s contract, its holders and the tokens an address holds', async () => {
      const { api } = setup((url) => {
        if (url.pathname.endsWith('/holders'))
          return json({
            items: [{ token: TOKEN, holder: OWNER, balance: '6592016136026920' }],
            nextCursor: null,
          });
        if (url.pathname.startsWith('/api/v1/owners/'))
          return json({
            items: [{ token: TOKEN, holder: OWNER, balance: '42' }],
            nextCursor: null,
          });
        return json({
          address: TOKEN,
          totalSupply: '1000000000000000000',
          owner: OWNER,
          template: {
            name: 'RC-Token',
            version: '1',
            mintable: true,
            maxSupply: '2000000000000000000',
            burnable: false,
            mutable: false,
          },
          codeHash: 'ab'.repeat(32),
          holders: 1,
        });
      });
      expect(await api.token(TOKEN)).toEqual({
        totalSupply: 10n ** 18n,
        owner: OWNER,
        template: {
          template: 'RC-Token',
          version: '1',
          mintable: true,
          maxSupply: 2n * 10n ** 18n,
          burnable: false,
          mutable: false,
        },
        codeHash: 'ab'.repeat(32),
      });
      expect(await api.tokenHolders(TOKEN)).toEqual([
        { address: OWNER, balance: 6_592_016_136_026_920n },
      ]);
      expect(await api.ownerTokens(OWNER)).toEqual(new Map([[TOKEN, 42n]]));
    });

    it('gives null tokenomics when the owner declared none, as the chain does', async () => {
      const none = setup(() => json({ updatedAt: null, allocations: [] }));
      expect(await none.api.tokenomics(TOKEN)).toBeNull();
      TestBed.resetTestingModule();
      const some = setup(() =>
        json({
          updatedAt: '2026-11-04T10:00:00Z',
          allocations: [{ purpose: 'Team', amount: '5', description: '', holder: OWNER }],
        }),
      );
      expect(await some.api.tokenomics(TOKEN)).toEqual({
        allocations: [{ purpose: 'Team', amount: 5n, description: '', holder: OWNER }],
        updatedAt: Date.parse('2026-11-04T10:00:00Z'),
      });
    });

    it('maps a collection’s contract onto the chain’s state', async () => {
      const { api } = setup(() =>
        json({
          owner: OWNER,
          mutable: false,
          codeHash: 'cd'.repeat(32),
          mint: {
            maxSupply: '1000',
            minted: '3',
            totalSupply: '3',
            mintPrice: '700000000000',
            maxPerWallet: 5,
            publicMint: true,
            baseUri: 'ipfs://base/',
            frozen: true,
          },
        }),
      );
      expect(await api.collectionContract(COLLECTION)).toEqual({
        owner: OWNER,
        mutable: false,
        codeHash: 'cd'.repeat(32),
        mint: {
          maxSupply: 1000n,
          minted: 3n,
          totalSupply: 3n,
          mintPrice: 700_000_000_000n,
          maxPerWallet: 5,
          publicMint: true,
          baseURI: 'ipfs://base/',
          frozen: true,
        },
      });
    });

    it('maps the Launchpad’s settings', async () => {
      const { api } = setup(() =>
        json({
          address: NETWORKS.mainnet.launchpadAddress,
          version: '1.8.0',
          tokenFee: '100000000000',
          collectionFee: '200000000000',
          importFee: '50000000000',
          presaleFeeBps: 200,
          deployDeposit: '100000000',
          paused: false,
          marketFeeBps: 100,
          holderDiscount: { collection: COLLECTION, bps: 3000 },
          pendingUpgrade: { codeHash: '0a0b', executableAt: '2026-11-07T22:20:25Z' },
        }),
      );
      expect(await api.launchpadSettings()).toEqual({
        version: '1.8.0',
        config: {
          tokenFee: 100_000_000_000n,
          collectionFee: 200_000_000_000n,
          importFee: 50_000_000_000n,
          presaleFeeBps: 200,
          deployDeposit: 100_000_000n,
          paused: false,
          marketFeeBps: 100,
        },
        holderDiscount: { collection: COLLECTION, bps: 3000 },
        pendingUpgrade: {
          codeHash: new Uint8Array([10, 11]),
          executableAt: Date.parse('2026-11-07T22:20:25Z'),
        },
      });
    });

    it('reads a launch without hidden characters, and its trades from an index', async () => {
      const trade = (index: number) => ({
        index,
        time: '2026-11-17T10:00:00Z',
        trader: OWNER,
        isBuy: index % 2 === 0,
        mas: '1000',
        tokens: '2000',
        sold: String(2000 * (index + 1)),
        masIn: String(1000 * (index + 1)),
        opId: `O${index}`,
      });
      const { api } = setup((url) =>
        url.pathname.endsWith('/trades')
          ? json({ items: [0, 1, 2].map(trade), nextCursor: null })
          : json({
              id: 2,
              token: TOKEN,
              creator: OWNER,
              createdAt: '2026-11-17T09:00:00Z',
              name: 'Core​ Claw',
              symbol: 'CCM',
              templateVersion: 1,
              templateHash: 'ff00',
              virtualMas: '1',
              targetMas: '2',
              tradeFeeBps: 100,
              graduationFeeBps: 200,
              sold: '3',
              masIn: '4',
              state: 'trading',
              autoFee: '5',
              pair: '',
              binStep: 0,
              graduatedAt: null,
              info: {
                description: '',
                logoUrl: '',
                bannerUrl: '',
                website: '',
                twitter: '',
                telegram: '',
                discord: '',
              },
              trades: 3,
              sellOutFrom: '2026-11-18T09:00:00Z',
            }),
      );
      expect(await api.fairLaunch(2n)).toMatchObject({
        id: 2n,
        name: 'Core Claw',
        state: 0,
        graduatedAt: 0,
        hidden: false,
        templateHash: new Uint8Array([255, 0]),
        trades: 3n,
      });
      const trades = await api.fairTrades(2n, 1n);
      expect(trades.map((t) => t.opId)).toEqual(['O1', 'O2']);
      expect(trades[0]).toEqual({
        time: Date.parse('2026-11-17T10:00:00Z'),
        trader: OWNER,
        isBuy: false,
        mas: 1000n,
        tokens: 2000n,
        sold: 4000n,
        masIn: 2000n,
        opId: 'O1',
      });
    });

    describe('or', () => {
      beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));

      it('keeps to the chain while it answers', async () => {
        const { api, http } = setup(() => json(status()));
        const fromApi = vi.fn(async () => 2);
        expect(await api.orWithSource('x', async () => 1, fromApi)).toEqual({
          value: 1,
          fromApi: false,
          syncedAt: null,
        });
        expect(fromApi).not.toHaveBeenCalled();
        expect(http).not.toHaveBeenCalled();
      });

      it('takes the API’s answer when the chain fails, and says so', async () => {
        const { api } = setup(() => json(status()));
        const chain = async (): Promise<number> => {
          throw new TypeError('chain down');
        };
        expect(await api.orWithSource('x', chain, async () => 2)).toEqual({
          value: 2,
          fromApi: true,
          syncedAt: new Date('2026-11-02T16:04:30.470726Z'),
        });
        expect(await api.or('x', chain, async () => 3)).toBe(3);
      });
    });
  });

  it('retries after a 429, then gives up', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const { api } = setup(() =>
        ++calls < 2
          ? new Response('', { status: 429, headers: { 'Retry-After': '1' } })
          : json({ items: [], nextCursor: null }),
      );
      const nfts = api.ownerNfts(OWNER);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await nfts).toEqual([]);
      expect(calls).toBe(2);

      TestBed.resetTestingModule();
      const busy = setup(() => new Response('', { status: 429 }));
      const refused = busy.api.ownerNfts(OWNER).catch((e) => e);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await refused).status).toBe(429);
      expect(busy.http).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits what Retry-After asks, within bounds', () => {
    expect(retryWait(null)).toBe(1_000);
    expect(retryWait('2')).toBe(2_000);
    expect(retryWait('60')).toBe(5_000);
    expect(retryWait('soon')).toBe(1_000);
  });
});
