/** Decimals every amount shows on screen (balances, lists, history). */
export const DISPLAY_DECIMALS = 2;

/**
 * Amount for display: exactly DISPLAY_DECIMALS decimals, cut (never rounded
 * up — 0.999 MAS shows 0.99, never more than is held), with thousands
 * separators: 1467.460080567 → "1,467.46". Display only — Review steps and
 * transaction details show exact amounts, and nothing here feeds a spend.
 * Works on the decimal string, so float noise can't shift a digit
 * (1.15 → "1.15", where Math.trunc(1.15 * 100) gives 114).
 */
export function formatDisplayAmount(amount: number): string {
  if (!Number.isFinite(amount)) return '—';
  const exact = Math.abs(amount).toLocaleString('en-US', {
    useGrouping: false,
    maximumFractionDigits: 20,
  });
  const [whole, fraction = ''] = exact.split('.');
  const cut = fraction.slice(0, DISPLAY_DECIMALS).padEnd(DISPLAY_DECIMALS, '0');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const negative = amount < 0 && /[1-9]/.test(whole + cut);
  return `${negative ? '-' : ''}${grouped}.${cut}`;
}

/**
 * A token balance for lists, from its smallest units: DISPLAY_DECIMALS decimals, cut, grouped
 * ("6,592,016.13"); below 0.01 its first two significant digits ("0.00012"), so a small balance
 * never reads 0. A token without decimals shows whole numbers only.
 */
export function formatBalance(units: bigint, decimals: number): string {
  if (units < 0n) return `-${formatBalance(-units, decimals)}`;
  const base = 10n ** BigInt(decimals);
  const whole = (units / base).toLocaleString('en-US');
  if (decimals === 0) return whole;
  const fraction = (units % base).toString().padStart(decimals, '0');
  const cut = fraction.slice(0, DISPLAY_DECIMALS).padEnd(DISPLAY_DECIMALS, '0');
  if (units >= base || units === 0n || /[1-9]/.test(cut)) return `${whole}.${cut}`;
  const first = fraction.search(/[1-9]/);
  return `0.${fraction.slice(0, first + 2).replace(/0+$/, '')}`;
}

const USD = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** A value in dollars: "$1,234.57"; "<$0.01" for a crumb above 0. */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.01) return '<$0.01';
  return USD.format(value);
}
