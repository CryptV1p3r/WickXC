/**
 * Company fundamentals from the SEC's EDGAR: the list of companies with their tickers, and
 * `companyfacts`, every figure a company has tagged in its reports since about 2009. The Python SDK
 * (`quantterminal.market`) reads both the same way; `fixtures/fundamentals` pins the two readers.
 *
 * What the documents leave to the reader:
 *
 * - No report covers a fourth quarter, and cash flows are given for the year so far. Such a quarter
 *   is the difference of two reports ("the year minus its first nine months") and its row says so
 *   ({@link SEC_CALCULATED}).
 * - A period is reported again a year later, sometimes with other figures. The latest report wins,
 *   but a difference takes both figures as they were first reported, or it would mix the two.
 * - A stock split changes every earlier figure per share. It shows as the same period's share count
 *   reported again as a multiple; what was filed before that is converted to today's shares.
 */

import { MarketDataError, type FundamentalRow } from './market.ts';

type MetricKind = 'flow' | 'per_share' | 'balance';
type Concept = readonly [taxonomy: string, name: string];

/**
 * Metric → XBRL concepts, as in `schemas/sec/concepts.json`. The first concept that has a period wins it. Revenue has had
 * several names for the same thing, so there the latest report wins, and the order counts within a report.
 */
export const SEC_METRICS: Readonly<Record<string, { kind: MetricKind; concepts: readonly Concept[] }>> = {
  revenue: {
    kind: 'flow',
    concepts: [
      ['us-gaap', 'RevenuesNetOfInterestExpense'],
      ['us-gaap', 'Revenues'],
      ['us-gaap', 'RevenueFromContractWithCustomerExcludingAssessedTax'],
      ['us-gaap', 'SalesRevenueNet'],
      ['us-gaap', 'RevenueFromContractWithCustomerIncludingAssessedTax'],
      ['ifrs-full', 'Revenue'],
      ['ifrs-full', 'RevenueFromContractsWithCustomers'],
    ],
  },
  gross_profit: {
    kind: 'flow',
    concepts: [
      ['us-gaap', 'GrossProfit'],
      ['ifrs-full', 'GrossProfit'],
    ],
  },
  operating_income: {
    kind: 'flow',
    concepts: [
      ['us-gaap', 'OperatingIncomeLoss'],
      ['ifrs-full', 'ProfitLossFromOperatingActivities'],
    ],
  },
  net_income: {
    kind: 'flow',
    concepts: [
      ['us-gaap', 'NetIncomeLoss'],
      ['us-gaap', 'ProfitLoss'],
      ['ifrs-full', 'ProfitLossAttributableToOwnersOfParent'],
      ['ifrs-full', 'ProfitLoss'],
    ],
  },
  eps_diluted: {
    kind: 'per_share',
    concepts: [
      ['us-gaap', 'EarningsPerShareDiluted'],
      ['us-gaap', 'EarningsPerShareBasicAndDiluted'],
      ['ifrs-full', 'DilutedEarningsLossPerShare'],
    ],
  },
  operating_cash_flow: {
    kind: 'flow',
    concepts: [
      ['us-gaap', 'NetCashProvidedByUsedInOperatingActivities'],
      ['us-gaap', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
      ['ifrs-full', 'CashFlowsFromUsedInOperatingActivities'],
    ],
  },
  capex: {
    kind: 'flow',
    concepts: [
      ['us-gaap', 'PaymentsToAcquirePropertyPlantAndEquipment'],
      ['us-gaap', 'PaymentsToAcquireProductiveAssets'],
      ['ifrs-full', 'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'],
    ],
  },
  total_assets: {
    kind: 'balance',
    concepts: [
      ['us-gaap', 'Assets'],
      ['ifrs-full', 'Assets'],
    ],
  },
  total_liabilities: {
    kind: 'balance',
    concepts: [
      ['us-gaap', 'Liabilities'],
      ['ifrs-full', 'Liabilities'],
    ],
  },
  equity: {
    kind: 'balance',
    concepts: [
      ['us-gaap', 'StockholdersEquity'],
      ['us-gaap', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
      ['ifrs-full', 'EquityAttributableToOwnersOfParent'],
      ['ifrs-full', 'Equity'],
    ],
  },
  cash: {
    kind: 'balance',
    concepts: [
      ['us-gaap', 'CashAndCashEquivalentsAtCarryingValue'],
      ['us-gaap', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],
      ['ifrs-full', 'CashAndCashEquivalents'],
    ],
  },
  long_term_debt: {
    kind: 'balance',
    concepts: [
      ['us-gaap', 'LongTermDebtNoncurrent'],
      ['us-gaap', 'LongTermDebt'],
      ['ifrs-full', 'LongtermBorrowings'],
    ],
  },
};

/** What was sold cost this much: gross profit for companies that do not state it themselves. */
const COST_OF_REVENUE: readonly Concept[] = [
  ['us-gaap', 'CostOfRevenue'],
  ['us-gaap', 'CostOfGoodsAndServicesSold'],
];
/** Liabilities, equity of every kind and what lies between the two: liabilities for companies that give no total. */
const BALANCE_TOTAL: Concept = ['us-gaap', 'LiabilitiesAndStockholdersEquity'];
const ALL_EQUITY: readonly Concept[] = [
  ['us-gaap', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
  ['us-gaap', 'StockholdersEquity'],
];
const BETWEEN: readonly Concept[] = [
  ['us-gaap', 'TemporaryEquityCarryingAmountAttributableToParent'],
  ['us-gaap', 'RedeemableNoncontrollingInterestEquityCarryingAmount'],
];
/** Averages over a period, reported again after a split. */
const AVERAGE_SHARES: readonly Concept[] = [
  ['us-gaap', 'WeightedAverageNumberOfSharesOutstandingBasic'],
  ['us-gaap', 'WeightedAverageNumberOfDilutedSharesOutstanding'],
  ['us-gaap', 'WeightedAverageNumberOfShareOutstandingBasicAndDiluted'],
  ['ifrs-full', 'WeightedAverageShares'],
  ['ifrs-full', 'AdjustedWeightedAverageShares'],
];
/** The count on a report's first page, then the balance sheet's. Companies with several classes of shares often give the first per class only, which the SEC leaves out. */
const COUNTED_SHARES: readonly Concept[] = [
  ['dei', 'EntityCommonStockSharesOutstanding'],
  ['us-gaap', 'CommonStockSharesOutstanding'],
];

/** Rows a report states as they are. */
export const SEC_SOURCE = 'sec-edgar';
/** Rows calculated from figures of the reports. */
export const SEC_CALCULATED = 'sec-edgar-calculated';

const ANNUAL = new Set(['10-K', '10-K/A', '10-KT', '10-KT/A', '20-F', '20-F/A', '40-F', '40-F/A']);
const QUARTERLY = new Set(['10-Q', '10-Q/A', '10-QT', '10-QT/A']);

const between = (days: number, [low, high]: readonly [number, number]): boolean => days >= low && days <= high;
const YEAR_DAYS = [350, 380] as const;
/** Some companies divide a year into quarters of 12 and 16 weeks. */
const QUARTER_DAYS = [75, 125] as const;
/** Half a year to a year: periods that contain earlier ones. */
const LONG_DAYS = [150, 380] as const;
/** Longer than any nine months. */
const NINE_MONTHS_DAYS = 300;
/** Reports filed later than this after the end of a period give it to compare the next one with. */
const FIRST_REPORTS_DAYS = 380;
/** Two reports may date the start of a year a few days apart. */
const START_SLACK = 4;

/** One figure of a report. Days are counted from 1970. */
interface Fact {
  start: number | null;
  end: number;
  value: number;
  form: string;
  /** `YYYY-MM-DD`. */
  filed: string;
  accession: string;
}

/** A figure for a period, and where it comes from. */
interface Figure {
  end: number;
  value: number;
  form: string;
  filed: string;
  calculated: boolean;
}

/** `Q` or `FY` and the day the period ends. */
type PeriodKey = `${'FY' | 'Q'}|${number}`;
type Figures = Map<PeriodKey, Figure>;

const DAY_MS = 86_400_000;
const dayOf = (iso: unknown): number | null => {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms / DAY_MS : null;
};
const isoOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
/** Four decimals, halves up, in both SDKs. */
const round4 = (value: number): number => Math.floor(value * 1e4 + 0.5) / 1e4;

class Facts {
  constructor(private readonly facts: Record<string, unknown>) {}

  units([taxonomy, name]: Concept): string[] {
    return Object.keys(record(record(record(this.facts[taxonomy])[name]).units));
  }

  /** The figures of a concept in annual and quarterly reports, in the order they were filed. */
  of([taxonomy, name]: Concept, unit: string): Fact[] {
    const entries = record(record(record(this.facts[taxonomy])[name]).units)[unit];
    if (!Array.isArray(entries)) return [];
    const out: Fact[] = [];
    for (const raw of entries as unknown[]) {
      const { start, end, val, form, filed, accn } = record(raw);
      const [last, first] = [dayOf(end), start === undefined ? null : dayOf(start)];
      if (last === null || (start !== undefined && first === null) || typeof val !== 'number' || !Number.isFinite(val)) continue;
      if (typeof form !== 'string' || !(ANNUAL.has(form) || QUARTERLY.has(form)) || dayOf(filed) === null) continue;
      out.push({ start: first, end: last, value: val, form, filed: filed as string, accession: typeof accn === 'string' ? accn : '' });
    }
    return out.sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0));
  }
}

/** The currency of the newest report. One that adds a translation into dollars gives fewer figures in them. */
function currencyOf(facts: Facts): string {
  let newest = '';
  let counts = new Map<string, number>();
  for (const metric of ['net_income', 'total_assets', 'revenue']) {
    for (const concept of SEC_METRICS[metric]?.concepts ?? []) {
      for (const unit of facts.units(concept)) {
        if (!/^[A-Z]{3}$/.test(unit)) continue;
        for (const { filed } of facts.of(concept, unit)) {
          if (filed < newest) continue;
          if (filed > newest) [newest, counts] = [filed, new Map()];
          counts.set(unit, (counts.get(unit) ?? 0) + 1);
        }
      }
    }
  }
  let best: [string, number] = ['USD', 0];
  for (const [unit, count] of [...counts].sort(([a], [b]) => (a < b ? -1 : 1))) if (count > best[1]) best = [unit, count];
  return best[0];
}

// -- splits ----------------------------------------------------------------------------------------

export interface SecSplit {
  /** New shares for each old one: 10 for ten for one, 0.125 when eight became one. */
  ratio: number;
  /** The first report in new shares, `YYYY-MM-DD`. */
  filed: string;
}

const SPLIT_TOLERANCE = 0.005;
const FRACTIONS = [3 / 2, 4 / 3, 5 / 4];
const MAX_SPLIT = 100;

/** The split that multiplies shares by about `factor`, or `null` when no usual one does. */
function splitOf(factor: number): number | null {
  if (!(factor > 0)) return null;
  const up = factor >= 1 ? factor : 1 / factor;
  const near = [Math.round(up), ...FRACTIONS].find((n) => n > 1 && n <= MAX_SPLIT && Math.abs(up / n - 1) <= SPLIT_TOLERANCE);
  return near === undefined ? null : factor >= 1 ? near : 1 / near;
}

function splitsOf(facts: Facts): SecSplit[] {
  const again: { from: string; to: string; factor: number }[] = [];
  for (const concept of AVERAGE_SHARES) {
    const before = new Map<string, Fact>();
    for (const fact of facts.of(concept, 'shares')) {
      const key = `${fact.start}|${fact.end}`;
      const known = before.get(key);
      if (known !== undefined && known.filed < fact.filed && known.value > 0) again.push({ from: known.filed, to: fact.filed, factor: fact.value / known.value });
      before.set(key, fact);
    }
  }
  // By the later report, and there the shortest way back first: it holds the fewest splits.
  again.sort((a, b) => (a.to !== b.to ? (a.to < b.to ? -1 : 1) : a.from === b.from ? 0 : a.from < b.from ? 1 : -1));
  const splits: SecSplit[] = [];
  for (const { from, to, factor } of again) {
    // What the splits found so far do not explain.
    const rest = splits.reduce((f, s) => (s.filed > from && s.filed <= to ? f / s.ratio : f), factor);
    const ratio = splitOf(rest);
    if (ratio !== null) splits.push({ ratio, filed: to });
  }
  return splits;
}

/** Shares of today for one of the time a report was filed. */
const sharesSince = (splits: readonly SecSplit[], filed: string): number => splits.reduce((f, s) => (s.filed > filed ? f * s.ratio : f), 1);

// -- periods ---------------------------------------------------------------------------------------

const figure = (fact: Fact, value = fact.value, calculated = false): Figure => ({ end: fact.end, value, form: fact.form, filed: fact.filed, calculated });

/** A figure a report states goes before a calculated one. Of two stated ones the later report's counts, of two calculated ones the first's. */
const supersedes = (a: Figure, b: Figure): boolean => (a.calculated !== b.calculated ? b.calculated : a.calculated ? a.filed < b.filed : a.filed > b.filed);

/** The years and quarters of a concept that counts over a period; `sums` says that a long period is the sum of its parts. */
function periodsOf(facts: readonly Fact[], sums: boolean): Figures {
  // Every version of a period, in the order they were filed.
  const spans = new Map<string, { start: number; end: number; versions: Fact[] }>();
  for (const fact of facts) {
    if (fact.start === null) continue;
    const days = fact.end - fact.start;
    // Some companies also give the last twelve months in every quarterly report; a year is what an annual one covers.
    if (days >= NINE_MONTHS_DAYS && !ANNUAL.has(fact.form)) continue;
    const key = `${fact.start}|${fact.end}`;
    const span = spans.get(key);
    if (span === undefined) spans.set(key, { start: fact.start, end: fact.end, versions: [fact] });
    else span.versions.push(fact);
  }
  const out: Figures = new Map();
  const put = (key: PeriodKey, found: Figure) => {
    const known = out.get(key);
    if (known === undefined || !supersedes(known, found)) out.set(key, found);
  };
  for (const { start, end, versions } of spans.values()) {
    const latest = versions[versions.length - 1] as Fact;
    const days = end - start;
    if (between(days, YEAR_DAYS)) put(`FY|${end}`, figure(latest));
    if (between(days, QUARTER_DAYS)) put(`Q|${end}`, figure(latest));
    if (!sums || !between(days, LONG_DAYS)) continue;
    // The last quarter of a longer period: that period less the same one a quarter earlier.
    const whole = versions.findLast((v) => (dayOf(v.filed) as number) - end <= FIRST_REPORTS_DAYS) ?? (versions[0] as Fact);
    let part: { value: number; off: number } | null = null;
    for (const shorter of spans.values()) {
      const off = Math.abs(shorter.start - start);
      if (off > START_SLACK || !between(end - shorter.end, QUARTER_DAYS) || (part !== null && part.off <= off)) continue;
      const then = shorter.versions.findLast((v) => v.filed <= whole.filed);
      if (then !== undefined) part = { value: then.value, off };
    }
    if (part !== null) put(`Q|${end}`, figure(whole, whole.value - part.value, true));
  }
  return out;
}

/** Puts what `more` knows of periods `into` has none for; with `latest`, also of those `more` has from a later report. */
function fill(into: Figures, more: Figures, latest = false): void {
  for (const [key, value] of more) {
    const known = into.get(key);
    if (known === undefined || (latest && supersedes(value, known))) into.set(key, value);
  }
}

/** The balances of a concept by the day they are of, the latest report's where several give one. */
function balancesOf(facts: readonly Fact[]): Map<number, Figure> {
  const out = new Map<number, Figure>();
  for (const fact of facts) if (fact.start === null) out.set(fact.end, figure(fact));
  return out;
}

/** The first concept with a balance for each day. */
function balances(facts: Facts, concepts: readonly Concept[], unit: string): Map<number, Figure> {
  const out = new Map<number, Figure>();
  for (const concept of concepts) for (const [end, value] of balancesOf(facts.of(concept, unit))) if (!out.has(end)) out.set(end, value);
  return out;
}

/** Calculated from several figures: as new as the newest of them. */
const combined = (value: number, parts: readonly Figure[]): Figure => {
  const newest = parts.reduce((a, b) => (b.filed > a.filed ? b : a));
  return { ...newest, value, calculated: true };
};

// -- a company -------------------------------------------------------------------------------------

/** The newest annual or quarterly report. */
export interface SecReport {
  form: string;
  /** `YYYY-MM-DD`. */
  filed: string;
  period_end: string;
  /** Its page on the SEC's website. */
  url: string;
}

export interface SecCompanyFacts {
  /** Ten digits. */
  cik: string;
  name: string;
  /** What the figures are in; `USD` for nearly all. */
  currency: string;
  report: SecReport | null;
  splits: SecSplit[];
  rows: FundamentalRow[];
}

/** 52 weeks that end closest to New Year's Eve can end in the first days of January. */
function fiscalYearOf(end: number): number {
  return new Date((end - 7) * DAY_MS).getUTCFullYear();
}

/** Counted shares may be this far from the average of the period, or they are of one class only. */
const SHARE_BAND = [0.5, 2] as const;

/** How many shares there are, by day: the first count that is as new as the figures and fits the average of the period. */
function sharesOf(facts: Facts, splits: readonly SecSplit[], newest: number): Map<PeriodKey, Figure> {
  const today = (f: Fact): Fact => ({ ...f, value: f.value * sharesSince(splits, f.filed) });
  const averages: Figures = new Map();
  for (const concept of AVERAGE_SHARES) fill(averages, periodsOf(facts.of(concept, 'shares').map(today), false));
  const last = (list: Iterable<Figure>): Figure | null => [...list].reduce<Figure | null>((a, b) => (a === null || b.end > a.end ? b : a), null);
  const average = last(averages.values());
  for (const concept of COUNTED_SHARES) {
    const counted = balancesOf(facts.of(concept, 'shares').map(today));
    const count = last(counted.values());
    if (count === null || count.end < newest) continue;
    if (average !== null && average.value > 0 && !between(count.value / average.value, SHARE_BAND)) continue;
    const out = new Map<PeriodKey, Figure>();
    for (const [end, value] of counted) if (value.value > 0) out.set(`${ANNUAL.has(value.form) ? 'FY' : 'Q'}|${end}`, value);
    return out;
  }
  if (average === null || average.end < newest) return new Map();
  return new Map([...averages].map(([key, value]) => [key, { ...value, calculated: true }]));
}

/** A company's figures from its `companyfacts` document, as rows of the fundamentals table under `symbol`. */
export function parseSecCompanyFacts(payload: unknown, symbol: string): SecCompanyFacts {
  const document = record(payload);
  const number = Number(document.cik);
  if (!Number.isInteger(number) || number <= 0) throw new MarketDataError('sec', 'not a companyfacts document');
  const cik = String(number).padStart(10, '0');
  const facts = new Facts(record(document.facts));
  const currency = currencyOf(facts);
  const splits = splitsOf(facts);
  const found = new Map<string, Figures>();

  const flows = (concepts: readonly Concept[], unit: string, { perShare = false, latest = false } = {}): Figures => {
    const out: Figures = new Map();
    for (const concept of concepts) {
      const reported = facts.of(concept, unit);
      fill(out, periodsOf(perShare ? reported.map((f) => ({ ...f, value: f.value / sharesSince(splits, f.filed) })) : reported, true), latest);
    }
    if (perShare) for (const f of out.values()) f.value = round4(f.value);
    return out;
  };
  for (const [metric, { kind, concepts }] of Object.entries(SEC_METRICS)) {
    if (kind === 'per_share') found.set(metric, flows(concepts, `${currency}/shares`, { perShare: true }));
    if (kind === 'flow') found.set(metric, flows(concepts, currency, { latest: metric === 'revenue' }));
  }
  const [revenue, gross] = [found.get('revenue') as Figures, found.get('gross_profit') as Figures];
  for (const [key, cost] of flows(COST_OF_REVENUE, currency)) {
    const sales = revenue.get(key);
    if (sales !== undefined && !gross.has(key)) gross.set(key, combined(sales.value - cost.value, [sales, cost]));
  }

  // A balance belongs to the year or quarter that ends on its day. A quarter ends with every year.
  const [years, quarters] = [new Set<number>(), new Set<number>()];
  for (const figures of found.values()) {
    for (const [key, { end }] of figures) {
      quarters.add(end);
      if (key.startsWith('FY')) years.add(end);
    }
  }
  const newest = Math.max(0, ...quarters);
  const total = balances(facts, [BALANCE_TOTAL], currency);
  const equity = balances(facts, ALL_EQUITY, currency);
  const others = BETWEEN.map((concept) => balances(facts, [concept], currency));
  for (const [metric, { kind, concepts }] of Object.entries(SEC_METRICS)) {
    if (kind !== 'balance') continue;
    const byDay = balances(facts, concepts, currency);
    if (metric === 'total_liabilities') {
      for (const [end, all] of total) {
        const own = equity.get(end);
        if (own === undefined || byDay.has(end)) continue;
        const parts = [all, own, ...others.flatMap((o) => o.get(end) ?? [])];
        byDay.set(end, combined(parts.slice(1).reduce((sum, p) => sum - p.value, all.value), parts));
      }
    }
    const figures: Figures = new Map();
    for (const [end, value] of byDay) {
      if (years.has(end)) figures.set(`FY|${end}`, value);
      if (quarters.has(end)) figures.set(`Q|${end}`, value);
      if (quarters.size === 0) figures.set(`${ANNUAL.has(value.form) ? 'FY' : 'Q'}|${end}`, value);
    }
    found.set(metric, figures);
  }
  found.set('shares_outstanding', sharesOf(facts, splits, newest));

  const rows: FundamentalRow[] = [];
  for (const metric of [...found.keys()].sort()) {
    const unit = metric === 'shares_outstanding' ? 'shares' : metric === 'eps_diluted' ? `${currency}/shares` : currency;
    const entries = [...(found.get(metric) as Figures)].map(([key, f]) => ({ period: key.startsWith('FY') ? ('FY' as const) : ('Q' as const), ...f }));
    entries.sort((a, b) => (a.period === b.period ? a.end - b.end : a.period === 'FY' ? -1 : 1));
    for (const f of entries) {
      rows.push({
        symbol: symbol.toUpperCase(),
        cik,
        metric,
        fiscal_year: fiscalYearOf(f.end),
        fiscal_period: f.period,
        period_end: isoOf(f.end),
        value: f.value,
        unit,
        form: f.form,
        filed: f.filed,
        source: f.calculated ? SEC_CALCULATED : SEC_SOURCE,
      });
    }
  }
  return { cik, name: typeof document.entityName === 'string' ? document.entityName : '', currency, report: reportOf(facts, number, currency), splits, rows };
}

/** The report that was filed last, by the newest period it covers. */
function reportOf(facts: Facts, cik: number, currency: string): SecReport | null {
  let last: Fact | null = null;
  for (const metric of ['net_income', 'revenue', 'operating_cash_flow']) {
    for (const concept of SEC_METRICS[metric]?.concepts ?? []) {
      for (const fact of facts.of(concept, currency)) {
        if (last === null || fact.filed > last.filed || (fact.filed === last.filed && fact.end > last.end)) last = fact;
      }
    }
  }
  if (last === null) return null;
  const folder = last.accession.replaceAll('-', '');
  return {
    form: last.form,
    filed: last.filed,
    period_end: isoOf(last.end),
    url: /^\d{18}$/.test(folder) ? `https://www.sec.gov/Archives/edgar/data/${cik}/${folder}/` : `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-`,
  };
}

/** A company as the SEC lists it. */
export interface SecCompany {
  /** As the SEC writes it: `BRK-B`. */
  symbol: string;
  /** Ten digits. */
  cik: string;
  name: string;
  exchange: string | null;
}

/** `company_tickers_exchange.json`: every listed company, the largest first. */
export function parseSecCompanies(payload: unknown): SecCompany[] {
  const { fields, data } = record(payload);
  if (!Array.isArray(fields) || !Array.isArray(data)) throw new MarketDataError('sec', 'not a list of companies');
  const [cikAt, nameAt, tickerAt, exchangeAt] = ['cik', 'name', 'ticker', 'exchange'].map((f) => fields.indexOf(f)) as [number, number, number, number];
  const out = new Map<string, SecCompany>();
  for (const row of data as unknown[]) {
    if (!Array.isArray(row)) continue;
    const [cik, name, ticker, exchange] = [Number(row[cikAt]), row[nameAt] as unknown, row[tickerAt] as unknown, row[exchangeAt] as unknown];
    if (!Number.isInteger(cik) || cik <= 0 || typeof ticker !== 'string' || !/^[A-Za-z0-9.-]{1,15}$/.test(ticker) || typeof name !== 'string') continue;
    const symbol = ticker.toUpperCase();
    if (!out.has(symbol)) out.set(symbol, { symbol, cik: String(cik).padStart(10, '0'), name, exchange: typeof exchange === 'string' && exchange !== '' ? exchange : null });
  }
  if (out.size === 0) throw new MarketDataError('sec', 'the list of companies is empty');
  return [...out.values()];
}
