import { FairLaunchContract } from '../network/networks';
import { KNOWN_MEME_TEMPLATES, KNOWN_TEMPLATES } from '../launchpad/templates';
import {
  EXIT_DELAY_MS,
  contractOf,
  exitOpensAt,
  lastIdOf,
  poolAtLaunch,
  sellCurve,
  tokenSourceLabel,
} from './contracts';
import { STATE_COMPLETE, STATE_GRADUATED, STATE_TRADING } from './records';

const NEW: FairLaunchContract = { address: 'AS1new', firstId: 3n, version: '1.1.0' };
const OLD: FairLaunchContract = { address: 'AS1old', firstId: 1n, version: '1.0.0' };
const BOTH = [NEW, OLD];

function bytes(hash: string): Uint8Array {
  return new Uint8Array(hash.match(/../g)!.map((b) => parseInt(b, 16)));
}

describe('Fair Launch contracts', () => {
  it('finds the contract holding a launch id: the newest whose first id is at most it', () => {
    expect(contractOf(BOTH, 1n)).toBe(OLD);
    expect(contractOf(BOTH, 2n)).toBe(OLD);
    expect(contractOf(BOTH, 3n)).toBe(NEW);
    expect(contractOf(BOTH, 99n)).toBe(NEW);
    expect(contractOf(BOTH, 0n)).toBeNull();
    expect(contractOf([], 1n)).toBeNull();
  });

  it('knows the last id an older contract holds', () => {
    expect(lastIdOf(BOTH, OLD)).toBe(2n);
    expect(lastIdOf(BOTH, NEW)).toBeNull();
    expect(lastIdOf([OLD], OLD)).toBeNull();
  });

  it('makes the pool at launch from v1.1.0 on', () => {
    expect(poolAtLaunch(OLD)).toBe(false);
    expect(poolAtLaunch(NEW)).toBe(true);
    expect(poolAtLaunch({ ...NEW, version: '1.10.0' })).toBe(true);
    expect(poolAtLaunch(null)).toBe(false);
  });

  describe('sells reopened after a sell-out', () => {
    const soldOut = { state: STATE_COMPLETE, trades: 2n };
    const trades = [{ time: 1_000 }, { time: 5_000 }];

    it('7 days after the last trade (the buy that sold it out)', () => {
      expect(exitOpensAt(NEW, soldOut, trades)).toBe(5_000 + EXIT_DELAY_MS);
      expect(EXIT_DELAY_MS).toBe(604_800_000);
    });

    it('not while it trades, once on Dusa, nor on an older contract', () => {
      expect(exitOpensAt(NEW, { ...soldOut, state: STATE_TRADING }, trades)).toBeNull();
      expect(exitOpensAt(NEW, { ...soldOut, state: STATE_GRADUATED }, trades)).toBeNull();
      expect(exitOpensAt(OLD, soldOut, trades)).toBeNull();
    });

    it('not before the last trade is read', () => {
      expect(exitOpensAt(NEW, soldOut, trades.slice(0, 1))).toBeNull();
      expect(exitOpensAt(NEW, { ...soldOut, trades: 0n }, [])).toBeNull();
    });

    it('sells against the MAS left after the deferred call was paid, as the contract does', () => {
      const curve = { state: STATE_COMPLETE, masIn: 1_000n, autoFee: 90n };
      expect(sellCurve(curve).masIn).toBe(910n);
      expect(sellCurve({ ...curve, state: STATE_TRADING }).masIn).toBe(1_000n);
    });
  });

  describe("the token's source, by its code hash (UI-2)", () => {
    const meme = bytes(KNOWN_MEME_TEMPLATES[1]);
    const tokenV2 = bytes(KNOWN_TEMPLATES[0][2]);

    it('RC-Meme on v1.1.0', () => {
      expect(tokenSourceLabel(NEW, { templateHash: meme })).toBe('RC-Meme v1');
      expect(tokenSourceLabel(NEW, { templateHash: tokenV2 })).toBeNull();
    });

    it('RC-Token on older contracts', () => {
      expect(tokenSourceLabel(OLD, { templateHash: tokenV2 })).toBe('RC-Token v2');
      expect(tokenSourceLabel(OLD, { templateHash: meme })).toBeNull();
    });

    it('nothing for code the app has no source of', () => {
      expect(tokenSourceLabel(OLD, { templateHash: new Uint8Array([9, 9, 9]) })).toBeNull();
    });
  });
});
