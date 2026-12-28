import { demoHoldings } from './demo-balance';
import {
  OTHER_KEY,
  OTHER_RING_COLOR,
  RING_COLORS,
  formatShare,
  holdingKey,
  largestRemainder,
  portfolio,
} from './portfolio';
import { ValuedToken, masHolding } from './token-balances';

function row(
  address: string,
  usd: number | null,
  cappedBy: ValuedToken['cappedBy'] = null,
): ValuedToken {
  return {
    ...masHolding(1n),
    kind: 'token',
    address,
    name: address.toUpperCase(),
    symbol: address.toUpperCase(),
    link: ['/tokens', address],
    usd,
    cappedBy,
  };
}
const mas = (usd: number | null): ValuedToken => ({ ...masHolding(1n), usd, cappedBy: null });

describe('largestRemainder', () => {
  it('splits into whole parts that add up exactly', () => {
    expect(largestRemainder([1, 1, 1], 1000)).toEqual([334, 333, 333]);
    expect(largestRemainder([2, 1], 1000)).toEqual([667, 333]);
    const parts = largestRemainder([156.75, 72.23, 41.7, 19.06, 3.53, 0.41], 1000);
    expect(parts.reduce((s, p) => s + p, 0)).toBe(1000);
    expect(parts).toEqual([534, 246, 142, 65, 12, 1]);
  });

  it('gives nothing when there is nothing to split', () => {
    expect(largestRemainder([0, 0], 1000)).toEqual([0, 0]);
    expect(largestRemainder([], 1000)).toEqual([]);
  });
});

describe('portfolio', () => {
  it('gives each valued row a segment, in the list order, with the palette in order', () => {
    const p = portfolio([mas(6), row('a', 3), row('b', 1), row('c', null)]);
    expect(p.total).toBe(10);
    expect(p.slices.map((s) => [s.key, s.tenths, s.color])).toEqual([
      ['mas', 600, RING_COLORS[0]],
      ['a', 300, RING_COLORS[1]],
      ['b', 100, RING_COLORS[2]],
    ]);
    expect(p.slices.map((s) => s.fraction)).toEqual([0.6, 0.3, 0.1]);
    expect(p.slices.map((s) => s.capped)).toEqual([false, false, false]);
    expect(p.rows.get('a')).toEqual({ color: RING_COLORS[1], tenths: 300, slice: 'a' });
    expect(p.rows.has('c')).toBe(false);
  });

  it('folds the rows past the sixth into a grey "Other" when there are more than 7', () => {
    const rows = [mas(100), ...Array.from({ length: 8 }, (_, i) => row(`t${i}`, 10 - i))];
    const p = portfolio(rows);
    expect(p.slices.length).toBe(RING_COLORS.length);
    expect(p.slices.slice(0, 6).map((s) => s.color)).toEqual(RING_COLORS.slice(0, 6));
    const other = p.slices[6];
    expect(other).toMatchObject({ key: OTHER_KEY, label: '3 others', color: OTHER_RING_COLOR });
    expect(other.usd).toBe(5 + 4 + 3);
    expect(p.slices.reduce((s, x) => s + x.tenths, 0)).toBe(1000);
    // A folded row keeps its own share and points at "Other".
    expect(p.rows.get('t7')).toEqual({
      color: OTHER_RING_COLOR,
      tenths: p.rows.get('t7')!.tenths,
      slice: OTHER_KEY,
    });
    expect(p.rows.get('t7')!.tenths).toBeGreaterThan(0);
  });

  it('marks a capped value, and the Other segment that holds one', () => {
    const p = portfolio([mas(6), row('a', 3, 'pool')]);
    expect(p.slices.map((s) => s.capped)).toEqual([false, true]);
    const rows = [
      mas(100),
      ...Array.from({ length: 7 }, (_, i) => row(`t${i}`, 10 - i)),
      row('t7', 1, 'curve'),
    ];
    const slices = portfolio(rows).slices;
    expect(slices.slice(0, 6).some((s) => s.capped)).toBe(false);
    expect(slices[6]).toMatchObject({ key: OTHER_KEY, capped: true });
  });

  it('keeps every colour for exactly 7 valued rows', () => {
    const rows = [mas(7), ...Array.from({ length: 6 }, (_, i) => row(`t${i}`, 6 - i))];
    expect(portfolio(rows).slices.map((s) => s.color)).toEqual([...RING_COLORS]);
  });

  it('has no ring without values', () => {
    expect(portfolio([mas(null), row('a', null)])).toEqual({
      total: null,
      slices: [],
      rows: new Map(),
    });
    expect(portfolio([]).total).toBeNull();
  });

  it('keys MAS apart from the tokens', () => {
    expect(holdingKey(mas(1))).toBe('mas');
    expect(holdingKey(row('AS1x', 1))).toBe('AS1x');
  });
});

describe('formatShare', () => {
  it('shows tenths of a percent', () => {
    expect(formatShare(534)).toBe('53.4%');
    expect(formatShare(10)).toBe('1.0%');
    expect(formatShare(1000)).toBe('100%');
    expect(formatShare(0)).toBe('<0.1%');
  });
});

describe('demoHoldings', () => {
  it('turns the demo into rows without links and their prices', () => {
    const { held, prices } = demoHoldings({
      masUsd: 0.001,
      mas: '1.5',
      tokens: [
        { name: 'A', symbol: 'A', kind: 'meme', decimals: 6, balance: '2', masPrice: 3 },
        { name: 'B', symbol: 'B', kind: 'token', decimals: 0, balance: '5', masPrice: null },
        {
          name: 'C',
          symbol: 'C',
          kind: 'token',
          decimals: 0,
          balance: '1',
          masPrice: 2,
          masDepth: 1,
        },
      ],
    });
    expect(held.map((h) => [h.kind, h.symbol, h.balance, h.link])).toEqual([
      ['mas', 'MAS', 1_500_000_000n, null],
      ['meme', 'A', 2_000_000n, null],
      ['token', 'B', 5n, null],
      ['token', 'C', 1n, null],
    ]);
    expect([...prices]).toEqual([
      ['demo-0', { mas: 3, depthMas: Number.POSITIVE_INFINITY, source: 'curve' }],
      ['demo-2', { mas: 2, depthMas: 1, source: 'pool' }],
    ]);
  });
});
