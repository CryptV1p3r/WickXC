/**
 * Company fundamentals as a statement table: reported metrics by fiscal period (columns newest
 * first), ratios derived from them, and valuation at a price.
 */

import { SEC_CALCULATED, type FundamentalRow } from '@quantterminal/sdk';

export type Group = 'income' | 'balance' | 'cash' | 'ratios';
export const GROUP_LABELS: Record<Group, string> = { income: 'Income statement', balance: 'Balance sheet', cash: 'Cash flow', ratios: 'Growth and ratios' };

const METRICS: Record<string, { label: string; group: Group }> = {
  revenue: { label: 'Revenue', group: 'income' },
  gross_profit: { label: 'Gross profit', group: 'income' },
  operating_income: { label: 'Operating income', group: 'income' },
  net_income: { label: 'Net income', group: 'income' },
  eps_diluted: { label: 'EPS (diluted)', group: 'income' },
  total_assets: { label: 'Total assets', group: 'balance' },
  total_liabilities: { label: 'Total liabilities', group: 'balance' },
  equity: { label: "Shareholders' equity", group: 'balance' },
  cash: { label: 'Cash and equivalents', group: 'balance' },
  long_term_debt: { label: 'Long-term debt', group: 'balance' },
  operating_cash_flow: { label: 'Operating cash flow', group: 'cash' },
  capex: { label: 'Capital expenditure', group: 'cash' },
};

/** Flow metrics (summed over periods for trailing twelve months); the rest are balances. */
const FLOWS = new Set(['revenue', 'gross_profit', 'operating_income', 'net_income', 'eps_diluted', 'operating_cash_flow', 'capex']);

export type Period = 'FY' | 'Q';

export interface StatementRow {
  metric: string;
  label: string;
  group: Group;
  /** `ratio` rows are fractions; `value` rows are in `unit`. */
  kind: 'value' | 'ratio';
  unit: string;
  values: (number | null)[];
  /** Which values no report states: they were worked out from several. */
  calculated: boolean[];
}

export interface Statement {
  periods: { end: string; fiscalYear: number }[];
  rows: StatementRow[];
}

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY_MS;

const div = (a: number | null | undefined, b: number | null | undefined) =>
  a === null || a === undefined || b === null || b === undefined || b === 0 ? null : a / b;

/** Reported metrics of `period` (newest `limit` periods) with growth, margins, returns and free cash flow. */
export function statement(rows: readonly FundamentalRow[], period: Period, limit = 6): Statement {
  const own = rows.filter((r) => r.fiscal_period === period && Object.hasOwn(METRICS, r.metric));
  const all = [...new Set(own.map((r) => r.period_end))].sort().reverse();
  const ends = all.slice(0, limit);
  const byKey = new Map(own.map((r) => [`${r.metric}|${r.period_end}`, r]));
  const rowOf = (metric: string, end: string) => byKey.get(`${metric}|${end}`);
  const value = (metric: string, end: string) => rowOf(metric, end)?.value ?? null;
  const periods = ends.map((end) => ({ end, fiscalYear: own.find((r) => r.period_end === end)?.fiscal_year ?? Number(end.slice(0, 4)) }));
  const out: StatementRow[] = [];
  const add = (row: Omit<StatementRow, 'calculated'>, calculated: (end: string) => boolean = () => false) => {
    if (row.values.some((v) => v !== null)) out.push({ ...row, calculated: ends.map(calculated) });
  };
  for (const [metric, { label, group }] of Object.entries(METRICS)) {
    const unit = own.find((r) => r.metric === metric)?.unit ?? '';
    add({ metric, label, group, kind: 'value', unit, values: ends.map((end) => value(metric, end)) }, (end) => rowOf(metric, end)?.source === SEC_CALCULATED);
  }
  const freeCashFlow = (end: string) => {
    const [ocf, capex] = [value('operating_cash_flow', end), value('capex', end)];
    return ocf === null || capex === null ? null : ocf - capex;
  };
  const money = own.find((r) => r.metric === 'operating_cash_flow')?.unit ?? 'USD';
  add({ metric: 'free_cash_flow', label: 'Free cash flow', group: 'cash', kind: 'value', unit: money, values: ends.map(freeCashFlow) });
  /** Against the same months a year before; a year of losses gives no rate. */
  const growth = (metric: string) => (end: string) => {
    const before = all.find((e) => daysBetween(e, end) >= 350 && daysBetween(e, end) <= 380);
    const [now, then] = [value(metric, end), before === undefined ? null : value(metric, before)];
    return now === null || then === null || then <= 0 ? null : now / then - 1;
  };
  const ratios: [string, string, (end: string) => number | null][] = [
    ['revenue_growth', 'Revenue growth, 1 year', growth('revenue')],
    ['net_income_growth', 'Net income growth, 1 year', growth('net_income')],
    ['gross_margin', 'Gross margin', (end) => div(value('gross_profit', end), value('revenue', end))],
    ['operating_margin', 'Operating margin', (end) => div(value('operating_income', end), value('revenue', end))],
    ['net_margin', 'Net margin', (end) => div(value('net_income', end), value('revenue', end))],
    ['return_on_equity', 'Return on equity', (end) => (period === 'FY' ? div(value('net_income', end), value('equity', end)) : null)],
    ['debt_to_equity', 'Long-term debt / equity', (end) => div(value('long_term_debt', end), value('equity', end))],
  ];
  for (const [metric, label, f] of ratios) add({ metric, label, group: 'ratios', kind: 'ratio', unit: '', values: ends.map(f) });
  return { periods, rows: out };
}

export interface Valuation {
  /** Diluted EPS of the last four quarters, or of the last fiscal year when it has just ended or quarters are missing. */
  eps: number | null;
  epsBasis: 'TTM' | 'FY' | null;
  /** The last day of that time. */
  epsEnd: string | null;
  shares: number | null;
  /** The day they were counted. */
  sharesAt: string | null;
  marketCap: number | null;
  priceToEarnings: number | null;
  /** Revenue over the same basis as EPS. */
  revenue: number | null;
  priceToSales: number | null;
  /**
   * Why a price in dollars cannot be set against the figures: they are in another `currency`, or one share traded in the
   * US can stand for several of a `foreign` company's.
   */
  unmatched: 'currency' | 'foreign' | null;
  /**
   * What the reports give for each class of shares only, which the SEC's data leaves out: the earnings per share, the number of
   * shares, or both.
   */
  byClass: ('eps' | 'shares')[];
}

/** The last fiscal year of a flow metric, or the sum of the last four consecutive quarters when they go on after it. */
function trailing(rows: readonly FundamentalRow[], metric: string): { value: number | null; basis: 'TTM' | 'FY' | null; end: string | null } {
  const newestFirst = (period: Period) => rows.filter((r) => r.metric === metric && r.fiscal_period === period).sort((a, b) => b.period_end.localeCompare(a.period_end));
  const last4 = newestFirst('Q').slice(0, 4);
  const annual = newestFirst('FY')[0];
  const [first, last] = [last4[3], last4[0]];
  // Four quarter ends span about nine months when consecutive.
  if (FLOWS.has(metric) && first !== undefined && last !== undefined && daysBetween(first.period_end, last.period_end) > 240 && daysBetween(first.period_end, last.period_end) < 310) {
    // Per share, the quarters of a year do not quite add up to it, so a year that has just ended counts as it was reported.
    if (annual === undefined || annual.period_end < last.period_end) return { value: last4.reduce((s, r) => s + r.value, 0), basis: 'TTM', end: last.period_end };
  }
  return annual === undefined ? { value: null, basis: null, end: null } : { value: annual.value, basis: 'FY', end: annual.period_end };
}

/** Older than a year against the newest figures. */
const STALE_DAYS = 380;

/** Shares of this ticker for each one the company counts: Berkshire Hathaway reports in class A shares, and one is 1,500 of class B. */
const PER_COUNTED_SHARE: Readonly<Record<string, number>> = { 'BRK-B': 1_500 };

/** The money the figures are in: `USD`, or another currency for some foreign companies. */
export const currencyOf = (rows: readonly FundamentalRow[]): string => rows.find((r) => r.metric === 'revenue' || r.metric === 'net_income' || r.metric === 'total_assets')?.unit ?? 'USD';

/** Valuation at `price` in US dollars from the latest share count and trailing earnings and revenue. */
export function valuation(rows: readonly FundamentalRow[], price: number | null): Valuation {
  const each = PER_COUNTED_SHARE[rows[0]?.symbol ?? ''] ?? 1;
  const newest = (metric: string) => rows.filter((r) => r.metric === metric).reduce<FundamentalRow | null>((a, b) => (a === null || b.period_end > a.period_end ? b : a), null);
  const unmatched = currencyOf(rows) !== 'USD' ? 'currency' : (newest('net_income')?.form?.startsWith('20-F') ?? false) ? 'foreign' : null;
  // A company can stop to give a figure; the last one it gave says nothing about today.
  const latest = newest('net_income')?.period_end ?? null;
  const current = (end: string | null) => end !== null && (latest === null || daysBetween(end, latest) <= STALE_DAYS);
  const sum = (metric: string) => {
    const found = trailing(rows, metric);
    return current(found.end) ? found : { value: null, basis: null, end: null };
  };
  const [eps, revenue] = [sum('eps_diluted'), sum('revenue')];
  const last = newest('shares_outstanding');
  const count = current(last?.period_end ?? null) ? last : null;
  const counted = count?.value ?? null;
  const [earned, shares] = [eps.value === null ? null : eps.value / each, counted === null ? null : counted * each];
  const at = unmatched === null ? price : null;
  const marketCap = at === null || shares === null ? null : at * shares;
  return {
    eps: earned,
    epsBasis: eps.basis,
    epsEnd: eps.end,
    shares,
    sharesAt: count?.period_end ?? null,
    marketCap,
    priceToEarnings: earned !== null && earned > 0 ? div(at, earned) : null,
    revenue: revenue.value,
    priceToSales: div(marketCap, revenue.value),
    unmatched,
    byClass: latest === null ? [] : [...(current(newest('eps_diluted')?.period_end ?? null) ? [] : (['eps'] as const)), ...(count === null ? (['shares'] as const) : [])],
  };
}

/** Days after the end of a period by which its report is due, and some for the SEC to add it to its data. */
const DUE_DAYS = { quarter: 45 + 10, year: 90 + 10, foreign: 120 + 15 };

/**
 * The end of the newest period when a later report should be there by `now`, or `null`: the SEC's data of some companies is half a year
 * behind their reports.
 */
export function behindSince(rows: readonly FundamentalRow[], now: number): string | null {
  const ends = (period: Period) => rows.filter((r) => r.fiscal_period === period && r.metric === 'net_income').map((r) => r.period_end);
  const [year, quarter] = [ends('FY').sort().at(-1), ends('Q').sort().at(-1)];
  const newest = quarter ?? year;
  if (newest === undefined) return null;
  const since = (now - Date.parse(newest)) / DAY_MS;
  if (quarter === undefined) return since > 366 + DUE_DAYS.foreign ? newest : null;
  // The next quarter may end the year, whose report has more time.
  const ofYear = year === undefined ? 0 : daysBetween(year, newest) % 365;
  return since > 92 + (ofYear > 240 && ofYear < 300 ? DUE_DAYS.year : DUE_DAYS.quarter) ? newest : null;
}
