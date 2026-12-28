import { CHAIN_ID } from '@massalabs/massa-web3';

export type NetworkId = 'mainnet' | 'buildnet';

/**
 * What the home page shows of the membership collection before the chain answers. Name and
 * symbol can't change on-chain; logo and description can (the record read then replaces them).
 */
export interface MembershipPreview {
  readonly address: string;
  readonly name: string;
  readonly symbol: string;
  readonly logoUrl: string;
  readonly description: string;
}

/** Dusa, Massa's DEX (Liquidity Book, Core V2): docs.dusa.io/deployment-addresses. */
export interface DusaConfig {
  readonly factory: string;
  readonly router: string;
  /** Wrapped MAS: the quote token of every MAS pool. */
  readonly wmas: string;
  /** Bin steps open for new pools (the Factory's presets), smallest first. */
  readonly binSteps: readonly number[];
  /** Dusa's app, for links to a pool; null when it has none for this network. */
  readonly appUrl: string | null;
  /**
   * The dollar token whose MAS pools give MAS its USD price (USDC.e on mainnet: 6 decimals,
   * pools in this Factory); null where there is none.
   */
  readonly usd: { readonly token: string; readonly decimals: number } | null;
}

/** A Fair Launch SC of a network (NetworkConfig.fairLaunches). */
export interface FairLaunchContract {
  readonly address: string;
  /** Its first launch id: 1 for the first contract, then the previous one's last id + 1. */
  readonly firstId: bigint;
  /** Its `version()`, fixed: a Fair Launch contract can't be upgraded. */
  readonly version: string;
}

export interface NetworkConfig {
  readonly id: NetworkId;
  readonly label: string;
  readonly chainId: bigint;
  /** Launchpad SC address on this network (smart-contract/deployments/<network>.json). */
  readonly launchpadAddress: string | null;
  /**
   * RustCore's membership collection, shown on the home page before the Launchpad's holder
   * discount names it (holderDiscount wins once set); null when there is none yet.
   */
  readonly membership: MembershipPreview | null;
  /**
   * The RustCore API (rust-core-api) indexing this network's Launchpad: the app reads large
   * collections from it, and the chain when it's null, down or behind.
   */
  readonly apiUrl: string | null;
  /** Dusa on this network; null when it isn't deployed there. */
  readonly dusa: DusaConfig | null;
  /**
   * The Fair Launch SCs (bonding-curve memecoins that list themselves on Dusa) on this network,
   * newest first (smart-contract/deployments/fair-launch-<network>.json, the older ones in
   * deployments/history/). New launches go to the first; the older ones keep trading theirs.
   * Launch ids go on from one contract to the next: an id belongs to the newest contract whose
   * firstId is at most it. Empty until one is deployed there.
   */
  readonly fairLaunches: readonly FairLaunchContract[];
  /**
   * The block explorer (address and operation pages: /address/<a>, /op/<id>); null where there is
   * none. Massa's explorer serves mainnet only (2026-11-16); buildnet links to it too.
   */
  readonly explorerUrl: string | null;
}

export const NETWORKS: Readonly<Record<NetworkId, NetworkConfig>> = {
  mainnet: {
    id: 'mainnet',
    label: 'Mainnet',
    chainId: CHAIN_ID.Mainnet,
    // smart-contract/deployments/mainnet.json — deployed as v1.0.0, upgraded in place since
    launchpadAddress: 'AS1LbJFfhZpq8DehV7Uw5XQxCyfXtwgUUoiZSTsHcyhEGB7RPWyP',
    // Core Keepers (CKEEP), RustCore's collection (logo and description as set on 2026-10-23).
    membership: {
      address: 'AS125HSzXL9sphoniiqezuYKX3mGNuuS19yLQKvaJUGyEkfALpVTB',
      name: 'Core Keepers',
      symbol: 'CKEEP',
      logoUrl: 'https://nft.rustcoremassa.com/collection/logo.png',
      description:
        '1,000 cartoon crabs, the NFT collection of the RustCore team. Same crab, same pose: ' +
        'only the colors and traits change, and every Keeper carries some rust. 10 Genesis ' +
        'one-of-ones (#1-#10) and 990 Keepers with unique trait combinations. The mint funds ' +
        "the development and maintenance of RustCore's services, existing and new. Holders get " +
        'a discount on RustCore Launchpad fees, with more benefits to come. Art and a ' +
        'supporter badge, not an investment.',
    },
    apiUrl: 'https://api.rustcoremassa.com',
    // Bin steps checked with createLBPair simulations on 2026-11-04.
    dusa: {
      factory: 'AS127Lxdux4HCUkZL89SrRYR5kq2u8t64Jt3aYj786t6fBF1cZGcu',
      router: 'AS1gUwVGA3A5Dnmev8c2BjBR2wC8y9hb7CFZXVzLb1iwASFHUZ1p',
      wmas: 'AS12U4TZfNK7qoLyEERBBRDMu8nm5MKoRzPXDXans4v9wdATZedz9',
      binSteps: [20, 25, 50, 100],
      appUrl: 'https://app.dusa.io',
      usd: { token: 'AS1hCJXjndR4c9vekLWsXGnrdigp4AaZ7uYG3UKFzzKnWVsrNLPJ', decimals: 6 },
    },
    fairLaunches: [
      // smart-contract/deployments/fair-launch-mainnet.json (v1.1.0, deployed 2026-12-28).
      {
        address: 'AS1X7qbtBggyX6vedYuy31afGv4vt5SvHzK65g8DUkEzLrKkAa8R',
        firstId: 3n,
        version: '1.1.0',
      },
      // smart-contract/deployments/history/fair-launch-mainnet-v1.0.0.json (deployed 2026-11-17):
      // launches #1 and #2, which keep trading there; its launch fee is out of reach.
      {
        address: 'AS12PwFGZtxWWa2KGPPdSoGeYMSNkG74NsuFb3SAdz3U52L1twTp3',
        firstId: 1n,
        version: '1.0.0',
      },
    ],
    explorerUrl: 'https://explorer.massa.net',
  },
  buildnet: {
    id: 'buildnet',
    label: 'Buildnet',
    chainId: CHAIN_ID.Buildnet,
    // smart-contract/deployments/buildnet-1.8.0.json (v1.8.0: presale tokens taken back by
    // their owner). Older ones: buildnet-1.6.0.json, buildnet-1.4.0.json, buildnet-1.2.0.json,
    // and buildnet.json (upgraded in place to v1.1.0).
    launchpadAddress: 'AS12rFvAEoLamej3EM4FugHpXrsEyhDmpMkJPsUyCikH8AeGfPGTg',
    membership: null,
    // No public buildnet API. To try one locally: `cargo run` in rust-core-api with
    // RUSTCORE__API__BIND=127.0.0.1:8081 (Massa Station uses 8080), then 'http://localhost:8081'.
    apiUrl: null,
    dusa: {
      factory: 'AS12w3vcEYn8VBX1utw1fSmFNbYv9vMvy5n8tqCJjoGz3vaQYEhfp',
      router: 'AS1xed5qTFcsWR2Ce7VLaAEHde8bJiTrX8JHM35qkHjmnqH1GFU8',
      wmas: 'AS12FW5Rs5YN2zdpEnqwj4iHUUPt9R4Eqjq2qtpJFNKW3mn33RuLU',
      binSteps: [20],
      appUrl: null,
      usd: null,
    },
    // smart-contract/deployments/fair-launch-buildnet.json (v1.1.0, from launch #2: target
    // 200 MAS, minimum time on the curve 10 min), then v1.0.0 (launch #1, closed with a
    // 1 000 000 000 MAS launch fee). Earlier ones in deployments/history/.
    fairLaunches: [
      {
        address: 'AS12o7udo5ZAicxaQvvb127dgsmZ7Ci9m6hnU1NNDtEXGEQCqtBH2',
        firstId: 2n,
        version: '1.1.0',
      },
      {
        address: 'AS1rkVpe7CKC9Ew6meJddQFDrfTGDzJFBGsmbJdhpV4W5QVGvYqF',
        firstId: 1n,
        version: '1.0.0',
      },
    ],
    // Massa's explorer has no buildnet: links go to the mainnet one anyway (user request,
    // 2026-11-16), to check every link in the development build. Buildnet addresses and
    // operations aren't found there.
    explorerUrl: 'https://explorer.massa.net',
  },
};

/** The Launchpad is live on mainnet; buildnet stays one click away for testing. */
export const DEFAULT_NETWORK: NetworkId = 'mainnet';

export function networkByChainId(chainId: bigint): NetworkConfig | undefined {
  return Object.values(NETWORKS).find((n) => n.chainId === chainId);
}
