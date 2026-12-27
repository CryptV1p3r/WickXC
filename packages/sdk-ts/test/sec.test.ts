/**
 * The reader of SEC company reports against ledgers of made-up companies
 * (`scripts/reference/fundamentals_fixtures.py`), and what it does with damaged documents.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MarketDataError, SEC_CALCULATED, SEC_METRICS, SEC_PREDECESSORS, SEC_SOURCE, parseSecCompanies, parseSecCompanyFacts, type SecReport, type SecSplit } from '../src/index.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const json = (...path: string[]): unknown => JSON.parse(readFileSync(join(ROOT, ...path), 'utf8'));

interface Company {
  symbol: string;
  document: { cik: number; entityName: string };
  earlier?: unknown;
  currency: string;
  splits: SecSplit[];
  report: SecReport;
  rows: [metric: string, period: string, periodEnd: string, value: number, unit: string, form: string, filed: string, calculated: boolean][];
}
const FIXTURE = json('fixtures', 'fundamentals', 'companies.json') as { directory: unknown; companies: Company[] };

it('uses the concepts of the shared table', () => {
  const { metrics } = json('schemas', 'sec', 'concepts.json') as { metrics: unknown };
  expect(SEC_METRICS).toEqual(metrics);
  expect(Object.keys(SEC_METRICS)).toEqual(Object.keys(metrics as object));
  expect(SEC_PREDECESSORS).toEqual((json('schemas', 'sec', 'predecessors.json') as { predecessors: unknown }).predecessors);
});

describe('a company', () => {
  it.each(FIXTURE.companies)('$symbol: reads what the books hold', (company) => {
    const read = parseSecCompanyFacts(company.document, company.symbol.toLowerCase(), company.earlier ?? null);
    expect(read.rows.map((r) => [r.metric, r.fiscal_period, r.period_end, r.value, r.unit, r.form, r.filed, r.source === SEC_CALCULATED])).toEqual(company.rows);
    expect(read.rows.every((r) => r.symbol === company.symbol && r.cik === read.cik && [SEC_SOURCE, SEC_CALCULATED].includes(r.source))).toBe(true);
    expect(read).toMatchObject({
      cik: String(company.document.cik).padStart(10, '0'),
      name: company.document.entityName,
      currency: company.currency,
      splits: company.splits,
      report: company.report,
    });
  });

  it('counts a year that ends in January as the year before', () => {
    const { rows } = parseSecCompanyFacts(FIXTURE.companies[1]?.document, 'KTCR');
    const years = new Map(rows.map((r) => [r.period_end, r.fiscal_year]));
    expect(years.get('2022-01-01')).toBe(2021);
    expect(years.get('2022-12-31')).toBe(2022);
  });

  // After a merger a company may restate its older share counts too, by any factor.
  it.each([
    [4, [4]],
    [0.1, [0.1]],
    [4.39, []],
    [96.4, []],
  ])('counts restated by %s are a split only when that is a ratio of whole numbers', (factor, ratios) => {
    const count = (year: number, val: number, filed: string) => ({ start: `${year}-01-01`, end: `${year}-12-31`, val, form: '10-K', filed, accn: filed });
    const counts: [number, number][] = [
      [2021, 100_000_000],
      [2022, 104_000_000],
      [2023, 109_000_000],
    ];
    const facts = [...counts.map(([y, n]) => count(y, n, '2024-02-10')), ...counts.slice(1).map(([y, n]) => count(y, Math.round(n * factor), '2025-02-10'))];
    const document = { cik: 1, facts: { 'us-gaap': { WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: facts } } } } };
    expect(parseSecCompanyFacts(document, 'ONE').splits.map((s) => s.ratio)).toEqual(ratios);
  });

  it.each([
    // A utility that gives the power plants it buys, and what it builds in no concept at all.
    [{ PaymentsToAcquireProductiveAssets: [155, 399, 3_453] }, undefined],
    // Another gives what it builds as improvements.
    [{ PaymentsToAcquireProductiveAssets: [155, 399, 3_453], PaymentsForCapitalImprovements: [6_100, 6_500, 7_000] }, 7_000],
  ])('takes what a utility buys for no capital expenditure: %o', (spent, capex) => {
    const report = { form: '10-K', filed: '2026-02-10', accn: '1' };
    const balance = [2023, 2024, 2025].map((y) => ({ ...report, end: `${y}-12-31`, val: 100_000 }));
    const flow = (values: number[]) => values.map((val, i) => ({ ...report, start: `${2023 + i}-01-01`, end: `${2023 + i}-12-31`, val }));
    const concepts = { LiabilitiesAndStockholdersEquity: balance, RegulatoryAssetsNoncurrent: balance, ...Object.fromEntries(Object.entries(spent).map(([name, values]) => [name, flow(values)])) };
    const facts = Object.fromEntries(Object.entries(concepts).map(([name, list]) => [name, { units: { USD: list } }]));
    const { rows } = parseSecCompanyFacts({ cik: 1, facts: { 'us-gaap': facts } }, 'ONE');
    expect(rows.findLast((r) => r.metric === 'capex')?.value).toBe(capex);
  });

  it('leaves damaged facts out', () => {
    const good = { start: '2024-01-01', end: '2024-12-31', form: '10-K', filed: '2025-02-10', accn: '0000000001-25-000001' };
    const facts = [
      { ...good, val: 5 },
      { ...good, val: null },
      { ...good, val: true },
      { ...good, val: Number.NaN },
      { ...good, val: 6, end: '2024-13-31' },
      { ...good, val: 7, start: null },
      { ...good, val: 8, filed: 'soon' },
      { ...good, val: 9, form: 'S-1' },
      'nonsense',
    ];
    const read = parseSecCompanyFacts({ cik: 1, facts: { 'us-gaap': { Revenues: { units: { USD: facts } } } } }, 'ONE');
    expect(read.rows.map((r) => [r.metric, r.value])).toEqual([['revenue', 5]]);
    expect(read.report?.url).toBe('https://www.sec.gov/Archives/edgar/data/1/000000000125000001/');
    expect(parseSecCompanyFacts({ cik: 1, facts: { dei: null } }, 'ONE')).toMatchObject({ rows: [], report: null, currency: 'USD', splits: [] });
  });

  it('refuses what is not a company document', () => {
    for (const payload of [null, 'x', {}, { cik: 0 }, { cik: 'abc', facts: {} }]) expect(() => parseSecCompanyFacts(payload, 'X')).toThrow(MarketDataError);
  });
});

describe('the list of companies', () => {
  it('keeps the order, every ticker once, and leaves out what is none', () => {
    expect(parseSecCompanies(FIXTURE.directory)).toEqual([
      { symbol: 'LNTN', cik: '0009990001', name: 'LANTERN HARBOR CORP', exchange: 'Nasdaq' },
      { symbol: 'KTCR', cik: '0009990002', name: 'Kettle & Crane Stores, Inc.', exchange: 'NYSE' },
      { symbol: 'KTCR-B', cik: '0009990002', name: 'Kettle & Crane Stores, Inc.', exchange: 'NYSE' },
      { symbol: 'NRDV', cik: '0009990003', name: 'Nordvik Energi ASA', exchange: null },
      { symbol: 'QBAY', cik: '0009990004', name: 'Quarry Bay Holdings Inc.', exchange: 'NYSE' },
    ]);
  });

  it('refuses another document', () => {
    for (const payload of [null, {}, { fields: ['cik'], data: 'x' }, { fields: ['cik', 'name', 'ticker', 'exchange'], data: [] }]) expect(() => parseSecCompanies(payload)).toThrow(MarketDataError);
  });
});
