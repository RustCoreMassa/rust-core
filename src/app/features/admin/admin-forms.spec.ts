import { LaunchpadConfig } from '../../core/launchpad/records';
import {
  configFromForm,
  feeFormOf,
  holderDiscountFromForm,
  isWasm,
  percentToBps,
  sameProject,
  templateCoins,
} from './admin-forms';

const COLLECTION = 'AS12qtY6289wWKz19dXn2GtPuKKAt8KnkG9XZAjotaWEVRjMhrN3e';

const CONFIG: LaunchpadConfig = {
  tokenFee: 1_000_000_000n,
  collectionFee: 1_500_000_000n,
  importFee: 500_000_000n,
  presaleFeeBps: 250,
  marketFeeBps: 100,
  deployDeposit: 100_000_000n,
  paused: true,
};

describe('admin forms', () => {
  it('turns percentages into basis points, up to the 10 % cap', () => {
    expect(percentToBps('2')).toBe(200);
    expect(percentToBps('2.5')).toBe(250);
    expect(percentToBps('0,25')).toBe(25);
    expect(percentToBps('10')).toBe(1_000);
    expect(percentToBps('10.01')).toBeNull();
    expect(percentToBps('5', 500)).toBe(500);
    expect(percentToBps('5.01', 500)).toBeNull();
    expect(percentToBps('1.234')).toBeNull();
    expect(percentToBps('-1')).toBeNull();
    expect(percentToBps('')).toBeNull();
  });

  it('reads the holder discount form', () => {
    expect(holderDiscountFromForm(` ${COLLECTION} `, '10')).toEqual({
      collection: COLLECTION,
      bps: 1_000,
    });
    expect(holderDiscountFromForm(COLLECTION, '50')).toEqual({
      collection: COLLECTION,
      bps: 5_000,
    });
    expect(holderDiscountFromForm('', 'anything')).toEqual({ collection: '', bps: 0 });
    expect('error' in holderDiscountFromForm(COLLECTION, '50.01')).toBe(true);
    expect('error' in holderDiscountFromForm(COLLECTION, '0')).toBe(true);
    expect('error' in holderDiscountFromForm(COLLECTION, '')).toBe(true);
    expect('error' in holderDiscountFromForm('AU1' + COLLECTION.slice(3), '10')).toBe(true);
  });

  it('round-trips a config through the form, keeping the pause flag', () => {
    const result = configFromForm(feeFormOf(CONFIG), true);
    expect(result).toEqual({ config: CONFIG });
  });

  it('reports every bad field', () => {
    const form = {
      ...feeFormOf(CONFIG),
      tokenFee: 'abc',
      importFee: '',
      presaleFee: '20',
      marketFee: '5.5',
    };
    const result = configFromForm(form, false);
    expect('errors' in result && Object.keys(result.errors).sort()).toEqual([
      'importFee',
      'marketFee',
      'presaleFee',
      'tokenFee',
    ]);
  });

  it('recognizes WebAssembly files and prices a template upload', () => {
    expect(isWasm(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 9]))).toBe(true);
    expect(isWasm(new TextEncoder().encode('{"not":"wasm"}'))).toBe(false);
    expect(templateCoins(38_523)).toBe(3_872_300_000n + 50_000_000n);
  });
});

describe('sameProject', () => {
  const shown = { address: 'AS1a', symbol: 'ABC', verified: false, hidden: true };

  it('accepts the record on screen', () => {
    expect(sameProject(shown, { ...shown })).toBe(true);
  });

  it('refuses another contract, symbol or flag (audit UI-3: a list the chain no longer matches)', () => {
    expect(sameProject(shown, { ...shown, address: 'AS1b' })).toBe(false);
    expect(sameProject(shown, { ...shown, symbol: 'ABD' })).toBe(false);
    expect(sameProject(shown, { ...shown, verified: true })).toBe(false);
    expect(sameProject(shown, { ...shown, hidden: false })).toBe(false);
  });
});
