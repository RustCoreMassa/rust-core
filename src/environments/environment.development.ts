import type { DemoBalance } from '../app/core/launchpad/demo-balance';

/** `ng serve` settings: local files and a local IPFS node can be used while developing. */
export const environment = {
  /**
   * Gateway for ipfs:// links. To use your own IPFS node (Kubo), set it to its gateway, e.g.
   * 'http://127.0.0.1:8080/ipfs/'.
   */
  ipfsGateway: 'https://ipfs.io/ipfs/',
  /** Load http://localhost… metadata and images, e.g. from `npx http-server ./metadata --cors`. */
  allowLocalUrls: true,
  /** Networks the app offers: buildnet (the test network) only while developing. */
  networks: ['mainnet', 'buildnet'],
  /**
   * Made-up holdings for My Balance, to see the list and the ring without a wallet: open
   * /me?demo. MAS at its Dusa price of 2026-12-11; the tokens don't exist.
   */
  demoBalance: {
    masUsd: 0.000627,
    mas: '250000',
    tokens: [
      {
        name: 'Forge Credits',
        symbol: 'FORGE',
        kind: 'token',
        decimals: 18,
        balance: '48000',
        masPrice: 2.4,
      },
      {
        name: 'Ember Crab',
        symbol: 'CRAB',
        kind: 'meme',
        decimals: 9,
        balance: '9500000',
        masPrice: 0.007,
      },
      {
        name: 'Anvil',
        symbol: 'ANV',
        kind: 'token',
        imported: true,
        decimals: 6,
        balance: '3200',
        masPrice: 9.5,
      },
      {
        name: 'Spark Cat',
        symbol: 'SPARK',
        kind: 'meme',
        decimals: 9,
        balance: '1250000',
        masPrice: 0.0045,
      },
      {
        name: 'Lava Dust',
        symbol: 'LAVA',
        kind: 'token',
        decimals: 18,
        balance: '820',
        masPrice: 0.8,
        // A pool far too small for the price: the value shows capped at its MAS.
        masDepth: 40,
      },
      {
        name: 'Quiet Node',
        symbol: 'QNODE',
        kind: 'token',
        decimals: 18,
        balance: '1000',
        masPrice: null,
      },
      {
        name: 'Ash Ticket',
        symbol: 'ASH',
        kind: 'token',
        decimals: 0,
        balance: '25',
        masPrice: null,
      },
    ],
  } as DemoBalance | null,
};
