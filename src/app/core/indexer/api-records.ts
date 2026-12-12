import { Launch, Trade } from '../fairlaunch/records';
import { CollectionState } from '../launchpad/collection-reader';
import { Holder } from '../launchpad/holders';
import {
  HolderDiscount,
  LaunchpadConfig,
  Presale,
  ProjectInfo,
  Tokenomics,
  UpgradeProposal,
} from '../launchpad/records';
import { TokenState } from '../launchpad/token-reader';
import { stripHidden } from '../utils/hidden-chars';

// The API's answers for the reads the app falls back on, and their mapping onto the records
// the chain readers give, so a page can't tell where its data came from.

export interface RawInfo {
  description: string;
  logoUrl: string;
  bannerUrl: string;
  website: string;
  twitter: string;
  telegram: string;
  discord: string;
}

export interface RawPresale {
  id: number;
  tokenId: number;
  token: string;
  creator: string;
  tokensForSale: string;
  rate: string;
  softCap: string;
  hardCap: string;
  minBuy: string;
  maxBuy: string;
  start: string;
  end: string;
  raised: string;
  contributors: number;
  status: 'open' | 'success' | 'failed' | 'cancelled';
  withdrawn: boolean;
  feeBps: number;
  whitelist: boolean;
  publicFrom: string | null;
  whitelisted: number;
  vestFirstBps: number;
  vestCycleMs: number;
  vestCycleBps: number;
  finalizedAt: string | null;
  reclaimable: string;
}

export interface RawPresaleWallet {
  presaleId: number;
  address: string;
  contribution: string;
  claimed: string;
  whitelisted: boolean;
}

export interface RawContribution {
  presale: RawPresale;
  wallet: RawPresaleWallet;
}

export interface RawToken {
  address: string;
  totalSupply: string;
  owner: string;
  template: {
    name: string;
    version: string;
    mintable: boolean;
    maxSupply: string;
    burnable: boolean;
    mutable: boolean;
  } | null;
  codeHash: string;
  holders: number;
}

export interface RawTokenBalance {
  token: string;
  holder: string;
  balance: string;
}

export interface RawTokenomics {
  updatedAt: string | null;
  allocations: { purpose: string; amount: string; description: string; holder: string }[];
}

export interface RawCollectionContract {
  owner: string;
  mutable: boolean | null;
  codeHash: string;
  mint: {
    maxSupply: string;
    minted: string;
    totalSupply: string;
    mintPrice: string;
    maxPerWallet: number;
    publicMint: boolean;
    baseUri: string;
    frozen: boolean;
  } | null;
}

export interface RawLaunchpad {
  address: string;
  version: string;
  tokenFee: string;
  collectionFee: string;
  importFee: string;
  presaleFeeBps: number;
  deployDeposit: string;
  paused: boolean;
  marketFeeBps: number;
  holderDiscount: { collection: string; bps: number } | null;
  pendingUpgrade: { codeHash: string; executableAt: string } | null;
}

export interface RawFairLaunch {
  id: number;
  token: string;
  creator: string;
  createdAt: string;
  name: string;
  symbol: string;
  templateVersion: number;
  templateHash: string;
  virtualMas: string;
  targetMas: string;
  tradeFeeBps: number;
  graduationFeeBps: number;
  sold: string;
  masIn: string;
  state: 'trading' | 'complete' | 'graduated';
  autoFee: string;
  pair: string;
  binStep: number;
  graduatedAt: string | null;
  info: RawInfo;
  trades: number;
  sellOutFrom: string;
}

export interface RawTrade {
  index: number;
  time: string;
  trader: string;
  isBuy: boolean;
  mas: string;
  tokens: string;
  sold: string;
  masIn: string;
  opId: string;
}

/** What one address has in one presale. */
export interface PresaleWallet {
  contribution: bigint;
  claimed: bigint;
  whitelisted: boolean;
}

/** The Launchpad's settings as the API last read them. */
export interface LaunchpadSettings {
  version: string;
  config: LaunchpadConfig;
  holderDiscount: HolderDiscount | null;
  pendingUpgrade: UpgradeProposal | null;
}

const PRESALE_STATUS = { open: 0, success: 1, failed: 2, cancelled: 3 } as const;
const LAUNCH_STATE = { trading: 0, complete: 1, graduated: 2 } as const;

/** A time the API sends as ISO-8601, or null for "none": ms since the epoch, 0 for none. */
function ms(time: string | null): number {
  return time ? Date.parse(time) : 0;
}

export function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function info(raw: RawInfo): ProjectInfo {
  return { ...raw, description: stripHidden(raw.description) };
}

export function presale(raw: RawPresale): Presale {
  return {
    id: BigInt(raw.id),
    tokenId: BigInt(raw.tokenId),
    token: raw.token,
    creator: raw.creator,
    tokensForSale: BigInt(raw.tokensForSale),
    rate: BigInt(raw.rate),
    softCap: BigInt(raw.softCap),
    hardCap: BigInt(raw.hardCap),
    minBuy: BigInt(raw.minBuy),
    maxBuy: BigInt(raw.maxBuy),
    start: Date.parse(raw.start),
    end: Date.parse(raw.end),
    raised: BigInt(raw.raised),
    contributors: raw.contributors,
    status: PRESALE_STATUS[raw.status],
    withdrawn: raw.withdrawn,
    feeBps: raw.feeBps,
    whitelist: raw.whitelist,
    publicFrom: ms(raw.publicFrom),
    whitelisted: raw.whitelisted,
    vestFirstBps: raw.vestFirstBps,
    vestCycleMs: raw.vestCycleMs,
    vestCycleBps: raw.vestCycleBps,
    finalizedAt: ms(raw.finalizedAt),
  };
}

export function presaleWallet(raw: RawPresaleWallet): PresaleWallet {
  return {
    contribution: BigInt(raw.contribution),
    claimed: BigInt(raw.claimed),
    whitelisted: raw.whitelisted,
  };
}

export function tokenState(raw: RawToken): TokenState {
  const t = raw.template;
  return {
    totalSupply: BigInt(raw.totalSupply),
    owner: raw.owner,
    template: t && {
      template: t.name,
      version: t.version,
      mintable: t.mintable,
      maxSupply: BigInt(t.maxSupply),
      burnable: t.burnable,
      mutable: t.mutable,
    },
  };
}

export function holder(raw: RawTokenBalance): Holder {
  return { address: raw.holder, balance: BigInt(raw.balance) };
}

/** null when the owner declared none, as the chain's `getTokenomics`. */
export function tokenomics(raw: RawTokenomics): Tokenomics | null {
  if (!raw.allocations.length) return null;
  return {
    allocations: raw.allocations.map((a) => ({ ...a, amount: BigInt(a.amount) })),
    updatedAt: ms(raw.updatedAt),
  };
}

export function collectionState(raw: RawCollectionContract): CollectionState {
  const m = raw.mint;
  return {
    owner: raw.owner,
    mutable: raw.mutable,
    mint: m && {
      maxSupply: BigInt(m.maxSupply),
      minted: BigInt(m.minted),
      totalSupply: BigInt(m.totalSupply),
      mintPrice: BigInt(m.mintPrice),
      maxPerWallet: m.maxPerWallet,
      publicMint: m.publicMint,
      baseURI: m.baseUri,
      frozen: m.frozen,
    },
  };
}

export function launchpadSettings(raw: RawLaunchpad): LaunchpadSettings {
  return {
    version: raw.version,
    config: {
      tokenFee: BigInt(raw.tokenFee),
      collectionFee: BigInt(raw.collectionFee),
      importFee: BigInt(raw.importFee),
      presaleFeeBps: raw.presaleFeeBps,
      deployDeposit: BigInt(raw.deployDeposit),
      paused: raw.paused,
      marketFeeBps: raw.marketFeeBps,
    },
    holderDiscount: raw.holderDiscount,
    pendingUpgrade: raw.pendingUpgrade && {
      codeHash: fromHex(raw.pendingUpgrade.codeHash),
      executableAt: Date.parse(raw.pendingUpgrade.executableAt),
    },
  };
}

/** A launch the API serves: never a hidden one. */
export function launch(raw: RawFairLaunch): Launch {
  return {
    id: BigInt(raw.id),
    token: raw.token,
    creator: raw.creator,
    createdAt: Date.parse(raw.createdAt),
    name: stripHidden(raw.name),
    symbol: stripHidden(raw.symbol),
    templateVersion: raw.templateVersion,
    templateHash: fromHex(raw.templateHash),
    virtualMas: BigInt(raw.virtualMas),
    targetMas: BigInt(raw.targetMas),
    tradeFeeBps: raw.tradeFeeBps,
    graduationFeeBps: raw.graduationFeeBps,
    sold: BigInt(raw.sold),
    masIn: BigInt(raw.masIn),
    state: LAUNCH_STATE[raw.state],
    autoFee: BigInt(raw.autoFee),
    pair: raw.pair,
    binStep: raw.binStep,
    graduatedAt: ms(raw.graduatedAt),
    hidden: false,
    info: info(raw.info),
    trades: BigInt(raw.trades),
    sellOutFrom: Date.parse(raw.sellOutFrom),
  };
}

export function trade(raw: RawTrade): Trade {
  return {
    time: Date.parse(raw.time),
    trader: raw.trader,
    isBuy: raw.isBuy,
    mas: BigInt(raw.mas),
    tokens: BigInt(raw.tokens),
    sold: BigInt(raw.sold),
    masIn: BigInt(raw.masIn),
    opId: raw.opId,
  };
}
