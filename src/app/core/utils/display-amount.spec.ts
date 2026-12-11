import { formatBalance, formatDisplayAmount, formatUsd } from './display-amount';

describe('formatDisplayAmount', () => {
  it('shows exactly two decimals', () => {
    expect(formatDisplayAmount(251.311090385)).toBe('251.31');
    expect(formatDisplayAmount(5)).toBe('5.00');
    expect(formatDisplayAmount(0.1)).toBe('0.10');
  });

  it('cuts instead of rounding up — never shows more than is held', () => {
    expect(formatDisplayAmount(0.999)).toBe('0.99');
    expect(formatDisplayAmount(9.9999999)).toBe('9.99');
    expect(formatDisplayAmount(0.0049)).toBe('0.00');
  });

  it('is immune to float noise', () => {
    expect(formatDisplayAmount(1.15)).toBe('1.15');
    expect(formatDisplayAmount(4.35)).toBe('4.35');
  });

  it('groups thousands', () => {
    expect(formatDisplayAmount(1467.460080567)).toBe('1,467.46');
    expect(formatDisplayAmount(1234567.891)).toBe('1,234,567.89');
  });

  it('handles tiny, negative and non-finite values', () => {
    expect(formatDisplayAmount(1e-7)).toBe('0.00');
    expect(formatDisplayAmount(-12.345)).toBe('-12.34');
    expect(formatDisplayAmount(-0.001)).toBe('0.00');
    expect(formatDisplayAmount(Infinity)).toBe('—');
  });
});

describe('formatBalance', () => {
  it('cuts to two decimals, never rounding up, with thousands grouped', () => {
    expect(formatBalance(6_592_016_136_026_920n, 9)).toBe('6,592,016.13');
    expect(formatBalance(999_999_999n, 9)).toBe('0.99');
    expect(formatBalance(1_885_140_000_000n, 9)).toBe('1,885.14');
    expect(formatBalance(940_000_000n, 6)).toBe('940.00');
  });

  it('shows the first two significant digits below 0.01, so a balance never reads 0', () => {
    expect(formatBalance(123_000n, 9)).toBe('0.00012');
    expect(formatBalance(1n, 9)).toBe('0.000000001');
    expect(formatBalance(1_000_000n, 9)).toBe('0.001');
    expect(formatBalance(10_000_000n, 9)).toBe('0.01');
  });

  it('handles zero, no decimals, one decimal and negatives', () => {
    expect(formatBalance(0n, 9)).toBe('0.00');
    expect(formatBalance(1_234_567n, 0)).toBe('1,234,567');
    expect(formatBalance(55n, 1)).toBe('5.50');
    expect(formatBalance(-1_500_000_000n, 9)).toBe('-1.50');
  });
});

describe('formatUsd', () => {
  it('shows dollars with two decimals', () => {
    expect(formatUsd(940.006)).toBe('$940.01');
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd(0)).toBe('$0.00');
  });

  it('marks a crumb instead of showing $0.00', () => {
    expect(formatUsd(0.004)).toBe('<$0.01');
    expect(formatUsd(Number.NaN)).toBe('—');
  });
});
