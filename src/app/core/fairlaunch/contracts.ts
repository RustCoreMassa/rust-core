import { KIND_TOKEN, hex } from '../launchpad/records';
import { memeTemplateSource, templateSource } from '../launchpad/templates';
import { FairLaunchContract } from '../network/networks';
import { atLeast } from '../utils/version';
import { Launch, STATE_COMPLETE, Trade } from './records';

/**
 * Fair Launch v1.1.0: each launch's token is RC-Meme (wallets only until the move to Dusa), its
 * Dusa pool is made with the launch at the planned price, and sells reopen 7 days after a
 * sell-out that didn't move to Dusa (audit 2026-12-12, FL-1). Older contracts made the pool at
 * the graduation, which a pool created before it could block for good.
 */
export const POOL_AT_LAUNCH_VERSION = '1.1.0';

/** How long after its sell-out a curve that didn't move to Dusa reopens to sells (EXIT_DELAY_MS). */
export const EXIT_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

/** The contract holding launch `id`: the newest (first) whose first id is at most it. */
export function contractOf(
  contracts: readonly FairLaunchContract[],
  id: bigint,
): FairLaunchContract | null {
  return contracts.find((c) => c.firstId <= id) ?? null;
}

/** The last id a contract holds: the next (newer) contract's first id − 1; null for the newest. */
export function lastIdOf(
  contracts: readonly FairLaunchContract[],
  contract: FairLaunchContract,
): bigint | null {
  const i = contracts.findIndex((c) => c.address === contract.address);
  return i > 0 ? contracts[i - 1].firstId - 1n : null;
}

/** Does this contract make the pool with the launch (and lock the token until the graduation)? */
export function poolAtLaunch(contract: FairLaunchContract | null): boolean {
  return !!contract && atLeast(contract.version, POOL_AT_LAUNCH_VERSION);
}

/**
 * When a sold-out curve of a v1.1.0+ contract reopens to sells (ms): 7 days after its last trade,
 * the buy that sold it out. Null while it trades, once on Dusa, on older contracts, or while that
 * trade isn't read yet.
 */
export function exitOpensAt(
  contract: FairLaunchContract | null,
  l: Pick<Launch, 'state' | 'trades'>,
  trades: readonly Pick<Trade, 'time'>[],
): number | null {
  if (!poolAtLaunch(contract) || l.state !== STATE_COMPLETE) return null;
  if (BigInt(trades.length) !== l.trades || !trades.length) return null;
  return trades[trades.length - 1].time + EXIT_DELAY_MS;
}

/**
 * The curve a sell meets: while sold out (sells reopened), the contract first takes back the
 * deferred call's price from the MAS it holds, as `sell` and `quoteSellOf` do.
 */
export function sellCurve<T extends Pick<Launch, 'state' | 'masIn' | 'autoFee'>>(l: T): T {
  return l.state === STATE_COMPLETE ? { ...l, masIn: l.masIn - l.autoFee } : l;
}

/**
 * The source a launch's token was built from, found by its code hash (audit 2026-12-12, UI-2: the
 * label used to trust the record's version number): "RC-Meme v1", "RC-Token v2"… or null for
 * code the app has no source of.
 */
export function tokenSourceLabel(
  contract: FairLaunchContract | null,
  l: Pick<Launch, 'templateHash'>,
): string | null {
  const hash = hex(l.templateHash);
  if (poolAtLaunch(contract)) {
    const version = memeTemplateSource(hash);
    return version === null ? null : `RC-Meme v${version}`;
  }
  const version = templateSource(KIND_TOKEN, hash);
  return version === null ? null : `RC-Token v${version}`;
}
