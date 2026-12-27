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
 * - Reports hold slips: a figure in thousands of what it should be, a year's figure dated as its last
 *   quarter. The reader mends the ones that show in the document itself.
 * - A company that moved under a new holding company gets a new number, and its earlier reports stay
 *   under the old one ({@link SEC_PREDECESSORS}).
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
      ['us-gaap', 'RegulatedAndUnregulatedOperatingRevenue'],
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
      ['us-gaap', 'NetIncomeLossAvailableToCommonStockholdersBasic'],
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
      ['us-gaap', 'IncomeLossFromContinuingOperationsPerDilutedShare'],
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
      ['us-gaap', 'PaymentsToAcquireOilAndGasPropertyAndEquipment'],
      ['us-gaap', 'PaymentsToAcquireOtherPropertyPlantAndEquipment'],
      ['us-gaap', 'PaymentsForCapitalImprovements'],
      ['us-gaap', 'PaymentsToAcquireOtherProductiveAssets'],
      ['us-gaap', 'PaymentsForProceedsFromProductiveAssets'],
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
      ['us-gaap', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations'],
      ['us-gaap', 'Cash'],
      ['ifrs-full', 'CashAndCashEquivalents'],
    ],
  },
  long_term_debt: {
    kind: 'balance',
    concepts: [
      ['us-gaap', 'LongTermDebtNoncurrent'],
      ['us-gaap', 'LongTermDebtAndCapitalLeaseObligations'],
      ['us-gaap', 'LongTermNotesPayable'],
      ['us-gaap', 'LongTermDebt'],
      ['us-gaap', 'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities'],
      ['us-gaap', 'UnsecuredLongTermDebt'],
      ['us-gaap', 'SeniorLongTermNotes'],
      ['us-gaap', 'ConvertibleDebtNoncurrent'],
      ['us-gaap', 'ConvertibleLongTermNotesPayable'],
      ['ifrs-full', 'LongtermBorrowings'],
    ],
  },
};

/** What was sold cost this much: gross profit for companies that do not state it themselves. */
const COST_OF_REVENUE: readonly Concept[] = [
  ['us-gaap', 'CostOfRevenue'],
  ['us-gaap', 'CostOfGoodsAndServicesSold'],
];
/**
 * Lines of businesses whose cost of goods is only a part of what their sales cost (care that a health plan pays for, gas that a utility
 * buys): revenue less that part is no gross profit.
 */
const OTHER_COSTS: readonly Concept[] = [
  ['us-gaap', 'PolicyholderBenefitsAndClaimsIncurredNet'],
  ['us-gaap', 'RegulatoryAssetsNoncurrent'],
  ['us-gaap', 'RealEstateInvestmentPropertyNet'],
  ['us-gaap', 'RealEstateInvestments'],
  ['us-gaap', 'DirectCostsOfLeasedAndRentedPropertyOrEquipment'],
  ['us-gaap', 'ExplorationExpense'],
];
/** What a landlord spends on the buildings it has. What it pays for more of them, many times that, is no upkeep. */
const IMPROVEMENTS = 'PaymentsForCapitalImprovements';
/** Lines of utilities and oil producers. They put several percent of their assets into networks and wells every year. */
const BUILDERS: readonly Concept[] = [
  ['us-gaap', 'PublicUtilitiesPropertyPlantAndEquipmentNet'],
  ['us-gaap', 'RegulatoryAssetsNoncurrent'],
  ['us-gaap', 'ExplorationExpense'],
  ['us-gaap', 'ResultsOfOperationsRevenueFromOilAndGasProducingActivities'],
];
/** A concept that usually holds less than this part of a builder's assets is not what it builds, but what it buys besides. */
const LEAST_BUILT = 0.01;
/** A concept that usually holds less than this part of another is a small part of what that one counts. */
const SMALL_PART = 0.1;
/** Bonds, which some companies count apart from what they borrow. */
const BONDS: Concept = ['ifrs-full', 'NoncurrentPortionOfNoncurrentBondsIssued'];
/** What a bank earns on interest, and everything else: revenue for banks that give no total. */
const NET_INTEREST: Concept = ['us-gaap', 'InterestIncomeExpenseNet'];
const OTHER_INCOME: Concept = ['us-gaap', 'NoninterestIncome'];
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

/** Companies under a new number (left), and the number that their earlier reports are under, as in `schemas/sec/predecessors.json`. */
export const SEC_PREDECESSORS: Readonly<Record<string, string>> = {
  '0001958086': '0001000229',
  '0001984060': '0001910950',
  '0001993004': '0000073088',
  '0001996862': '0001144519',
  '0002011641': '0001832433',
  '0002013745': '0001340122',
  '0002024218': '0001549922',
  '0002081043': '0001840904',
  '0002115436': '0000034088',
  '0002119322': '0001438231',
  '0002152623': '0001593538',
};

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
/** Two share counts this close are the same one, rounded. */
const SAME = 0.005;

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

/** What an entry must be off by to be a figure in thousands, millions or billions of what it should be, or the reverse. */
const SCALES = [1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9];

const isReport = (form: unknown): form is string => typeof form === 'string' && (ANNUAL.has(form) || QUARTERLY.has(form));

class Facts {
  /** Reports of a predecessor count up to the first of the company's own. */
  private readonly own: string;

  constructor(
    private readonly facts: Record<string, unknown>,
    private readonly earlier: Record<string, unknown> | null = null,
  ) {
    this.own = earlier === null ? '' : Facts.first(facts);
  }

  private static first(facts: Record<string, unknown>): string {
    let first = '9999-12-31';
    for (const concepts of Object.values(facts)) {
      for (const concept of Object.values(record(concepts))) {
        for (const entries of Object.values(record(record(concept).units))) {
          if (!Array.isArray(entries)) continue;
          for (const raw of entries as unknown[]) {
            const { form, filed } = record(raw);
            if (isReport(form) && typeof filed === 'string' && filed < first) first = filed;
          }
        }
      }
    }
    return first;
  }

  units([taxonomy, name]: Concept): string[] {
    return [...new Set([this.facts, this.earlier].flatMap((facts) => Object.keys(record(record(record(facts?.[taxonomy])[name]).units))))];
  }

  /** The figures of a concept in annual and quarterly reports, in the order they were filed. */
  of(concept: Concept, unit: string): Fact[] {
    const before = this.earlier === null ? [] : read(this.earlier, concept, unit).filter((f) => f.filed < this.own);
    const out = [...before, ...read(this.facts, concept, unit)].sort((a, b) => (a.filed < b.filed ? -1 : a.filed > b.filed ? 1 : 0));
    // Where two reports give a figure a thousand times apart, the one of the concept's usual size is right.
    const right = new Map<string, number>();
    let usual: number | null = null;
    for (const { start, end, value } of out) {
      const key = `${start}|${end}`;
      const known = right.get(key);
      if (known === undefined) right.set(key, value);
      if (known === undefined || !misscaled(known, value)) continue;
      usual ??= Math.log10(middle(out.flatMap((f) => (f.value === 0 ? [] : [Math.abs(f.value)]))));
      const [a, b] = [known, value].map((v) => Math.abs(Math.log10(Math.abs(v)) - (usual as number))) as [number, number];
      if (b < a) right.set(key, value);
    }
    if (usual !== null) {
      for (const fact of out) {
        const value = right.get(`${fact.start}|${fact.end}`) as number;
        if (misscaled(value, fact.value)) fact.value = value;
      }
    }
    return out;
  }
}

const misscaled = (a: number, b: number): boolean => a !== b && b !== 0 && SCALES.some((scale) => Math.abs(a / (b * scale) - 1) <= SAME);
const middle = (list: number[]): number => list.sort((a, b) => a - b)[Math.floor(list.length / 2)] as number;

function read(facts: Record<string, unknown>, [taxonomy, name]: Concept, unit: string): Fact[] {
  const entries = record(record(record(facts[taxonomy])[name]).units)[unit];
  if (!Array.isArray(entries)) return [];
  const out: Fact[] = [];
  for (const raw of entries as unknown[]) {
    const { start, end, val, form, filed, accn } = record(raw);
    const [last, first] = [dayOf(end), start === undefined ? null : dayOf(start)];
    if (last === null || (start !== undefined && first === null) || typeof val !== 'number' || !Number.isFinite(val)) continue;
    if (!isReport(form) || dayOf(filed) === null) continue;
    out.push({ start: first, end: last, value: val, form, filed: filed as string, accession: typeof accn === 'string' ? accn : '' });
  }
  return out;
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

const FRACTIONS = [3 / 2, 4 / 3, 5 / 4];
const MAX_SPLIT = 100;
/** Averages that were restated by less say that there was no split. */
const NO_SPLIT = 0.1;

/** The split that multiplies shares by about `factor`, or `null` when no usual one does. */
function splitOf(factor: number): number | null {
  if (!(factor > 0)) return null;
  const up = factor >= 1 ? factor : 1 / factor;
  // Among large numbers every factor is near a whole one, so there it has to be nearer.
  const near = [Math.round(up), ...FRACTIONS].find((n) => n > 1 && n <= MAX_SPLIT && Math.abs(up / n - 1) <= Math.min(SAME, 0.1 / n));
  return near === undefined ? null : factor >= 1 ? near : 1 / near;
}

/** Between two reports, the shares of every period that both give were multiplied by this. */
interface Restated {
  /** Places of the two reports among all that count; the split is in one of those after `from`, up to `to`. */
  from: number;
  to: number;
  factor: number;
}

/** By two reports, the factors between their figures for the same periods. */
function factorsOf(facts: Facts, concepts: readonly Concept[], unit: string, factorOf: (now: number, then: number) => number | null): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const concept of concepts) {
    const before = new Map<string, Fact>();
    for (const fact of facts.of(concept, unit)) {
      const key = `${fact.start}|${fact.end}`;
      const known = before.get(key);
      before.set(key, fact);
      const factor = known === undefined || known.filed === fact.filed ? null : factorOf(fact.value, known.value);
      if (known === undefined || factor === null) continue;
      const pair = `${known.filed}|${fact.filed}`;
      const factors = out.get(pair);
      if (factors === undefined) out.set(pair, [factor]);
      else factors.push(factor);
    }
  }
  return out;
}

function restatements(facts: Facts, currency: string): { days: string[]; restated: Restated[] } {
  const pairs = factorsOf(facts, AVERAGE_SHARES, 'shares', (now, then) => {
    if (!(now > 0 && then > 0)) return null;
    // Averages in millions of shares, and exact ones a year later.
    let factor = now / then;
    while (factor > MAX_SPLIT) factor /= 1e3;
    while (factor < 1 / MAX_SPLIT) factor *= 1e3;
    return factor;
  });
  // Companies with several classes of shares give the averages per class only, which the SEC leaves out. Then the earnings per share tell,
  // where there are two; cents are too coarse for small ones.
  for (const [pair, factors] of factorsOf(facts, SEC_METRICS.eps_diluted?.concepts ?? [], `${currency}/shares`, (now, then) => (Math.min(now, then) >= 1 ? then / now : null))) {
    if (factors.length > 1 && !pairs.has(pair)) pairs.set(pair, factors);
  }
  const days = [...new Set([...pairs.keys()].flatMap((pair) => pair.split('|')))].sort();
  const place = new Map(days.map((day, i) => [day, i]));
  const restated: Restated[] = [];
  for (const [pair, factors] of pairs) {
    const factor = middle(factors);
    // A split changes every period alike.
    if (factors.filter((f) => Math.abs(f / factor - 1) <= SAME).length * 2 <= factors.length) continue;
    const [from, to] = pair.split('|') as [string, string];
    restated.push({ from: place.get(from) as number, to: place.get(to) as number, factor });
  }
  // The shortest way first: it holds the fewest splits.
  restated.sort((a, b) => a.to - a.from - (b.to - b.from) || a.to - b.to);
  return { days, restated };
}

function splitsOf(facts: Facts, currency: string): SecSplit[] {
  const { days, restated } = restatements(facts, currency);
  const covers = (r: Restated, at: number): boolean => r.from < at && at <= r.to;
  const unchanged = restated.filter((r) => Math.abs(r.factor - 1) < NO_SPLIT);
  const found: { ratio: number; at: number }[] = [];
  for (const one of restated) {
    // What the splits found so far do not explain.
    const ratio = splitOf(found.reduce((f, s) => (covers(one, s.at) ? f / s.ratio : f), one.factor));
    if (ratio === null) continue;
    // The first report in new shares is one that no unchanged count spans. Of several, it is the one that explains most, then the latest.
    let best = { at: -1, count: 0 };
    for (let at = one.from + 1; at <= one.to; at += 1) {
      if (unchanged.some((r) => covers(r, at))) continue;
      const count = restated.filter((r) => covers(r, at) && Math.abs(r.factor / one.factor - 1) <= SAME).length;
      if (count >= best.count) best = { at, count };
    }
    if (best.at >= 0) found.push({ ratio, at: best.at });
  }
  return found.sort((a, b) => a.at - b.at).map(({ ratio, at }) => ({ ratio, filed: days[at] as string }));
}

/** Shares of today for one of the time a report was filed. */
const sharesSince = (splits: readonly SecSplit[], filed: string): number => splits.reduce((f, s) => (s.filed > filed ? f * s.ratio : f), 1);

// -- periods ---------------------------------------------------------------------------------------

const figure = (fact: Fact, value = fact.value, calculated = false): Figure => ({ end: fact.end, value, form: fact.form, filed: fact.filed, calculated });

/** A figure a report states goes before a calculated one. Of two stated ones the later report's counts, of two calculated ones the first's. */
const supersedes = (a: Figure, b: Figure): boolean => (a.calculated !== b.calculated ? b.calculated : a.calculated ? a.filed < b.filed : a.filed > b.filed);

interface Span {
  start: number;
  end: number;
  /** In the order they were filed. */
  versions: Fact[];
}

/** What the nine months before a day add up to. */
function nineMonths(spans: Iterable<Span>, until: number): Fact | null {
  for (const { start, end, versions } of spans) if (between(until - end, [0, START_SLACK]) && between(end - start, [NINE_MONTHS_DAYS - 60, NINE_MONTHS_DAYS])) return versions[versions.length - 1] as Fact;
  return null;
}

/** The years and quarters of a concept that counts over a period; `sums` says that a long period is the sum of its parts. */
function periodsOf(facts: readonly Fact[], sums: boolean): Figures {
  const spans = new Map<string, Span>();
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
  const years = new Map<number, Set<number>>();
  for (const { start, end, versions } of spans.values()) if (sums && between(end - start, YEAR_DAYS)) years.set(end, new Set(versions.map((v) => v.value)));
  for (const { start, end, versions } of spans.values()) {
    const latest = versions[versions.length - 1] as Fact;
    const days = end - start;
    if (between(days, YEAR_DAYS)) put(`FY|${end}`, figure(latest));
    if (between(days, QUARTER_DAYS)) {
      // Now and then a report dates the year's figure as the last quarter's, beside the right one or in its place.
      const year = years.get(end);
      const before = year === undefined && sums && ANNUAL.has(latest.form) ? nineMonths(spans.values(), start) : null;
      if (before !== null && before.value !== 0 && latest.value / before.value > 1) {
        put(`FY|${end}`, figure(latest));
        put(`Q|${end}`, figure(latest, latest.value - before.value, true));
      } else if (latest.value === 0 || year?.has(latest.value) !== true) put(`Q|${end}`, figure(latest));
    }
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

/** Days before the end of a year in which its first three quarters end. */
const EARLIER_QUARTERS = [60, 300] as const;

/** The last quarter of years that are there under another concept than their first nine months: the year less its other quarters. */
function lastQuarters(figures: Figures): void {
  const all = [...figures];
  for (const [key, year] of all) {
    if (!key.startsWith('FY') || figures.has(`Q|${year.end}`)) continue;
    const others = all.flatMap(([k, f]) => (k.startsWith('Q') && between(year.end - f.end, EARLIER_QUARTERS) ? [f] : []));
    if (others.length === 3) figures.set(`Q|${year.end}`, combined(others.reduce((rest, f) => rest - f.value, year.value), [year, ...others]));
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

/** Calculated from several figures: of the first one's day, and as new as the newest of them. */
const combined = (value: number, parts: readonly [Figure, ...Figure[]]): Figure => {
  const newest = parts.reduce((a, b) => (b.filed > a.filed ? b : a));
  return { ...newest, end: parts[0].end, value, calculated: true };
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

/** An average below is one in millions of shares. */
const FEWEST_SHARES = 10_000;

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
    // Some give the average in thousands or millions of shares.
    if (average !== null && average.value > 0 && ![1, 1e3, 1e6].some((scale) => between(count.value / (average.value * scale), SHARE_BAND))) continue;
    const out = new Map<PeriodKey, Figure>();
    for (const [end, value] of counted) if (value.value > 0) out.set(`${ANNUAL.has(value.form) ? 'FY' : 'Q'}|${end}`, value);
    return out;
  }
  if (average === null || average.end < newest || average.value < FEWEST_SHARES) return new Map();
  return new Map([...averages].map(([key, value]) => [key, { ...value, calculated: true }]));
}

/**
 * A company's figures from its `companyfacts` document, as rows of the fundamentals table under `symbol`; `earlier` is the document of the
 * company it goes on from ({@link SEC_PREDECESSORS}).
 */
export function parseSecCompanyFacts(payload: unknown, symbol: string, earlier: unknown = null): SecCompanyFacts {
  const document = record(payload);
  const number = Number(document.cik);
  if (!Number.isInteger(number) || number <= 0) throw new MarketDataError('sec', 'not a companyfacts document');
  const cik = String(number).padStart(10, '0');
  const facts = new Facts(record(document.facts), earlier === null ? null : record(record(earlier).facts));
  const currency = currencyOf(facts);
  const splits = splitsOf(facts, currency);
  const found = new Map<string, Figures>();

  const total = balances(facts, [BALANCE_TOTAL], currency);

  const flows = (concepts: readonly Concept[], unit: string, { perShare = false, latest = false } = {}): Figures => {
    const out: Figures = new Map();
    for (const concept of concepts) {
      const reported = facts.of(concept, unit);
      fill(out, periodsOf(perShare ? reported.map((f) => ({ ...f, value: f.value / sharesSince(splits, f.filed) })) : reported, true), latest);
    }
    lastQuarters(out);
    if (perShare) for (const f of out.values()) f.value = round4(f.value);
    return out;
  };
  /** The concepts of capital expenditure that fit the company. What holds only its offices, beside its wells or the machines it rents out, comes last. */
  const spending = (): Concept[] => {
    const builds = BUILDERS.some((concept) => facts.of(concept, currency).length > 0);
    const all = (SEC_METRICS.capex?.concepts ?? []).flatMap((concept) => {
      const years = new Map([...flows([concept], currency)].flatMap(([key, { end, value }]) => (key.startsWith('FY') ? [[end, value] as const] : [])));
      const shares = [...years].flatMap(([end, value]) => {
        const assets = total.get(end)?.value ?? 0;
        return assets > 0 ? [value / assets] : [];
      });
      return builds && shares.length > 0 && middle(shares) < LEAST_BUILT ? [] : [{ concept, years }];
    });
    const small = all.filter(({ concept, years }) =>
      all.some((other) => {
        const both = [...years].flatMap(([end, value]) => (other.years.has(end) ? [value < (other.years.get(end) as number) * SMALL_PART] : []));
        return concept[1] !== IMPROVEMENTS && both.filter(Boolean).length * 2 > both.length;
      }),
    );
    return [...all.filter((c) => !small.includes(c)), ...small].map(({ concept }) => concept);
  };
  for (const [metric, { kind, concepts }] of Object.entries(SEC_METRICS)) {
    if (kind === 'per_share') found.set(metric, flows(concepts, `${currency}/shares`, { perShare: true }));
    if (kind === 'flow' && metric !== 'capex') found.set(metric, flows(concepts, currency, { latest: metric === 'revenue' }));
  }
  found.set('capex', flows(spending(), currency));
  const [revenue, gross] = [found.get('revenue') as Figures, found.get('gross_profit') as Figures];
  const other = flows([OTHER_INCOME], currency);
  for (const [key, interest] of flows([NET_INTEREST], currency)) {
    const rest = other.get(key);
    if (rest === undefined) continue;
    const both = combined(interest.value + rest.value, [interest, rest]);
    // What a bank calls its contracts with customers is only its fees.
    if ((revenue.get(key)?.value ?? 0) < both.value * (1 - SAME)) revenue.set(key, both);
  }
  const partly = new Set(OTHER_COSTS.flatMap((concept) => facts.of(concept, currency).map((f) => f.end)));
  for (const [key, cost] of flows(COST_OF_REVENUE, currency)) {
    const sales = revenue.get(key);
    if (sales !== undefined && !gross.has(key) && !partly.has(cost.end)) gross.set(key, combined(sales.value - cost.value, [sales, cost]));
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
  const equity = balances(facts, ALL_EQUITY, currency);
  const others = BETWEEN.map((concept) => balances(facts, [concept], currency));
  for (const [metric, { kind, concepts }] of Object.entries(SEC_METRICS)) {
    if (kind !== 'balance') continue;
    const byDay = balances(facts, concepts, currency);
    if (metric === 'total_liabilities') {
      for (const [end, all] of total) {
        const own = equity.get(end);
        if (own === undefined || byDay.has(end)) continue;
        const parts: [Figure, ...Figure[]] = [all, own, ...others.flatMap((o) => o.get(end) ?? [])];
        byDay.set(end, combined(parts.slice(1).reduce((sum, p) => sum - p.value, all.value), parts));
      }
    }
    if (metric === 'long_term_debt') {
      for (const [end, bonds] of balances(facts, [BONDS], currency)) {
        const borrowed = byDay.get(end);
        // Bonds in what was borrowed would not be more than that.
        if (borrowed === undefined || bonds.value > borrowed.value) byDay.set(end, borrowed === undefined ? bonds : combined(borrowed.value + bonds.value, [borrowed, bonds]));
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
