import { ValuedToken, totalUsd } from './token-balances';

/**
 * The balance ring's colours, in segment order: the tokenomics chart's hues, lightened where
 * needed so the value under each name (14 px text in its segment's colour) reaches 4.5:1 on the
 * card. Checked for colour blindness on #1c1c21 as a closed ring (the last segment touches the
 * first): worst neighbours orange / green, ΔE 7.5 for deutan, legal with the gaps between
 * segments and the named rows; normal vision ≥ 17.7.
 */
export const RING_COLORS = [
  '#6d89f2',
  '#ed5863',
  '#18a7a1',
  '#e16c10',
  '#2aa654',
  '#da64a6',
  '#b5900a',
] as const;
/** The segment that holds every token past the sixth with a value, when there are more than 7. */
export const OTHER_RING_COLOR = '#adadb8';
export const OTHER_KEY = 'other';

/** One segment of the ring. */
export interface RingSlice {
  /** The key of its row (holdingKey), or OTHER_KEY. */
  readonly key: string;
  readonly label: string;
  readonly usd: number;
  /** Its value is an upper bound (ValuedToken.cappedBy), or holds one. */
  readonly capped: boolean;
  /** Its share of the total, 0 to 1. */
  readonly fraction: number;
  /** Its share in tenths of a percent: the slices add up to exactly 1000. */
  readonly tenths: number;
  readonly color: string;
}

/** A valued row's place in the ring. */
export interface RowShare {
  /** Its segment's colour. */
  readonly color: string;
  /** Its own share in tenths of a percent (a row folded into Other keeps its own). */
  readonly tenths: number;
  /** The segment it's drawn in: its own key, or OTHER_KEY. */
  readonly slice: string;
}

export interface Portfolio {
  /** Sum of the values; null when nothing has one. */
  readonly total: number | null;
  readonly slices: readonly RingSlice[];
  /** By row key; only the rows with a value above 0. */
  readonly rows: ReadonlyMap<string, RowShare>;
}

/** A balance row's key: 'mas' for MAS, else the token's address. */
export function holdingKey(row: { readonly kind: string; readonly address: string }): string {
  return row.kind === 'mas' ? 'mas' : row.address;
}

/**
 * Splits `whole` into integer parts proportional to `values` (largest remainder), so rounded
 * shares still add up to the whole.
 */
export function largestRemainder(values: readonly number[], whole: number): number[] {
  const sum = values.reduce((s, v) => s + v, 0);
  if (!(sum > 0)) return values.map(() => 0);
  const exact = values.map((v) => (v / sum) * whole);
  const parts = exact.map(Math.floor);
  let left = whole - parts.reduce((s, p) => s + p, 0);
  const order = exact.map((e, i) => [e - parts[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    parts[i]++;
    left--;
  }
  return parts;
}

/**
 * The ring for the balance list, in the list's order (MAS first, then by value): one segment per
 * row with a value above 0; with more than RING_COLORS.length of them, the rows past the sixth
 * fold into one grey "Other" segment.
 */
export function portfolio(rows: readonly ValuedToken[]): Portfolio {
  const valued = rows.filter((row) => row.usd !== null && row.usd > 0);
  const total = totalUsd(valued);
  if (total === null) return { total: totalUsd(rows), slices: [], rows: new Map() };
  const tenths = largestRemainder(
    valued.map((row) => row.usd!),
    1000,
  );
  const own = valued.length > RING_COLORS.length ? RING_COLORS.length - 1 : valued.length;
  const shares = new Map<string, RowShare>();
  const slices: RingSlice[] = [];
  valued.forEach((row, i) => {
    const key = holdingKey(row);
    if (i < own) {
      shares.set(key, { color: RING_COLORS[i], tenths: tenths[i], slice: key });
      slices.push({
        key,
        label: row.name,
        usd: row.usd!,
        capped: row.cappedBy !== null,
        fraction: row.usd! / total,
        tenths: tenths[i],
        color: RING_COLORS[i],
      });
    } else {
      shares.set(key, { color: OTHER_RING_COLOR, tenths: tenths[i], slice: OTHER_KEY });
    }
  });
  if (own < valued.length) {
    const rest = valued.slice(own);
    const usd = rest.reduce((sum, row) => sum + row.usd!, 0);
    slices.push({
      key: OTHER_KEY,
      label: `${rest.length} others`,
      usd,
      capped: rest.some((row) => row.cappedBy !== null),
      fraction: usd / total,
      tenths: tenths.slice(own).reduce((sum, t) => sum + t, 0),
      color: OTHER_RING_COLOR,
    });
  }
  return { total, slices, rows: shares };
}

/** A share in tenths of a percent as text: "53.4%", "100%", "<0.1%" for a value that rounds to 0. */
export function formatShare(tenths: number): string {
  if (tenths <= 0) return '<0.1%';
  if (tenths >= 1000) return '100%';
  return `${(tenths / 10).toFixed(1)}%`;
}
