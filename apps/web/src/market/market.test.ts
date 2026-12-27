import type { FundamentalRow } from '@quantterminal/sdk';
import { describe, expect, it } from 'vitest';

import { changeColor, changeRange } from './colors.ts';
import { behindSince, currencyOf, statement, valuation } from './fundamentals.ts';

describe('colors', () => {
  it('maps changes onto a diverging scale', () => {
    expect(changeColor(0, 0.02)).toBe('rgb(44, 47, 52)');
    expect(changeColor(0.05, 0.02)).toBe('rgb(47, 185, 138)');
    expect(changeColor(-0.02, 0.02)).toBe('rgb(238, 93, 108)');
    expect(changeColor(null, 0.02)).toBe('rgb(44, 47, 52)');
    expect(changeColor(0.01, 0.02)).toBe('rgb(46, 116, 95)');
  });

  it('scales to the 90th percentile of absolute changes', () => {
    const changes = Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? 1 : -1) * (i + 1) * 0.01);
    expect(changeRange(changes)).toBeCloseTo(0.1, 12);
    expect(changeRange([0.001, null])).toBe(0.005);
  });
});

const f = (metric: string, period: 'FY' | 'Q', end: string, value: number, unit = 'USD'): FundamentalRow => ({
  symbol: 'ACME',
  cik: '0000000001',
  metric,
  fiscal_year: Number(end.slice(0, 4)),
  fiscal_period: period,
  period_end: end,
  value,
  unit,
  form: period === 'FY' ? '10-K' : '10-Q',
  filed: null,
  source: 'test',
});

describe('fundamentals', () => {
  const rows: FundamentalRow[] = [
    f('revenue', 'FY', '2024-12-31', 1000),
    f('revenue', 'FY', '2025-12-31', 1200),
    f('gross_profit', 'FY', '2025-12-31', 600),
    f('operating_income', 'FY', '2025-12-31', 300),
    f('net_income', 'FY', '2025-12-31', 240),
    f('net_income', 'FY', '2024-12-31', 200),
    f('equity', 'FY', '2025-12-31', 1600),
    f('long_term_debt', 'FY', '2025-12-31', 400),
    f('operating_cash_flow', 'FY', '2025-12-31', 350),
    f('capex', 'FY', '2025-12-31', 50),
    f('eps_diluted', 'FY', '2025-12-31', 2.4, 'USD/shares'),
    f('shares_outstanding', 'FY', '2026-02-10', 100, 'shares'),
    ...['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'].map((end, i) => f('eps_diluted', 'Q', end, 0.5 + i * 0.1, 'USD/shares')),
    ...['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'].map((end) => f('revenue', 'Q', end, 300)),
  ];

  it('builds annual columns newest first with derived rows', () => {
    const s = statement(rows, 'FY');
    expect(s.periods).toEqual([
      { end: '2025-12-31', fiscalYear: 2025 },
      { end: '2024-12-31', fiscalYear: 2024 },
    ]);
    const row = (metric: string) => s.rows.find((r) => r.metric === metric)?.values;
    expect(row('revenue')).toEqual([1200, 1000]);
    expect(row('net_income')).toEqual([240, 200]);
    expect(row('free_cash_flow')).toEqual([300, null]);
    expect(row('gross_margin')).toEqual([0.5, null]);
    expect(row('net_margin')?.[0]).toBeCloseTo(0.2, 12);
    expect(row('net_margin')?.[1]).toBeCloseTo(0.2, 12);
    expect(row('return_on_equity')).toEqual([0.15, null]);
    expect(row('debt_to_equity')).toEqual([0.25, null]);
    expect(s.rows.some((r) => r.metric === 'shares_outstanding')).toBe(false);
    expect(statement(rows, 'Q').periods.map((p) => p.end)).toEqual(['2025-12-31', '2025-09-30', '2025-06-30', '2025-03-31']);
  });

  it('values the company on trailing quarters, falling back to the fiscal year', () => {
    const spring = [...rows, f('eps_diluted', 'Q', '2026-03-31', 0.9, 'USD/shares'), f('revenue', 'Q', '2026-03-31', 330)];
    const v = valuation(spring, 50);
    expect(v.epsBasis).toBe('TTM');
    expect(v.eps).toBeCloseTo(0.6 + 0.7 + 0.8 + 0.9, 12);
    expect(v.priceToEarnings).toBeCloseTo(50 / 3, 12);
    expect(v.shares).toBe(100);
    expect(v.marketCap).toBe(5000);
    expect(v.revenue).toBe(1230);
    expect(v.priceToSales).toBeCloseTo(5000 / 1230, 12);
    expect(v).toMatchObject({ epsEnd: '2026-03-31', sharesAt: '2026-02-10', byClass: [] });
    // The year as it was reported, not the 2.6 its quarters add up to.
    expect(valuation(rows, 48)).toMatchObject({ epsBasis: 'FY', epsEnd: '2025-12-31', eps: 2.4 });
    const annualOnly = valuation(rows.filter((r) => r.fiscal_period === 'FY'), 48);
    expect(annualOnly.epsBasis).toBe('FY');
    expect(annualOnly.priceToEarnings).toBeCloseTo(20, 12);
    expect(valuation(rows, null).marketCap).toBeNull();
  });

  it('says how much a period grew on the same months a year before', () => {
    const quarters = ['2024-03-30', '2024-06-29', '2025-03-29', '2025-06-28'].map((end, i) => f('revenue', 'Q', end, [100, 0, 125, 90][i] ?? 0));
    const table = statement(quarters, 'Q', 2);
    expect(table.periods.map((p) => p.end)).toEqual(['2025-06-28', '2025-03-29']);
    // Nothing can be said against a quarter without revenue.
    expect(table.rows.find((r) => r.metric === 'revenue_growth')?.values).toEqual([null, 0.25]);
    expect(statement(rows, 'FY').rows.find((r) => r.metric === 'net_income_growth')?.values).toEqual([0.2, null].map((v) => (v === null ? null : expect.closeTo(v, 12))));
  });

  it('marks the values no report states', () => {
    const [stated, calculated] = [f('capex', 'Q', '2025-09-30', 5), { ...f('capex', 'Q', '2025-12-31', 6), source: 'sec-edgar-calculated' }];
    expect(statement([stated, calculated], 'Q').rows.find((r) => r.metric === 'capex')).toMatchObject({ values: [6, 5], calculated: [true, false] });
  });

  it('sets no price in dollars against figures it does not belong to', () => {
    const inYuan = rows.map((r) => ({ ...r, unit: r.unit.replace('USD', 'CNY') }));
    expect(currencyOf(inYuan)).toBe('CNY');
    expect(valuation(inYuan, 50)).toMatchObject({ unmatched: 'currency', marketCap: null, priceToEarnings: null, priceToSales: null, eps: 2.4 });
    const foreign = rows.filter((r) => r.fiscal_period === 'FY').map((r) => ({ ...r, form: '20-F' }));
    expect(valuation(foreign, 50)).toMatchObject({ unmatched: 'foreign', marketCap: null, priceToEarnings: null });
  });

  it('counts Berkshire’s class B shares, of which 1,500 are one share of its reports', () => {
    const berkshire = [f('eps_diluted', 'FY', '2025-12-31', 45_000, 'USD/shares'), f('revenue', 'FY', '2025-12-31', 4e11), f('shares_outstanding', 'FY', '2025-12-31', 1.44e6, 'shares')].map((r) => ({ ...r, symbol: 'BRK-B' }));
    const v = valuation(berkshire, 500);
    expect([v.eps, v.priceToEarnings, v.marketCap]).toEqual([30, expect.closeTo(500 / 30, 12), 500 * 1.44e6 * 1500]);
  });

  it('knows what a company gives for each class of shares only', () => {
    const without = (...metrics: string[]) => valuation(rows.filter((r) => !metrics.includes(r.metric)), 50);
    expect(without('eps_diluted')).toMatchObject({ byClass: ['eps'], priceToEarnings: null, marketCap: 5000 });
    expect(without('eps_diluted', 'shares_outstanding')).toMatchObject({ byClass: ['eps', 'shares'], marketCap: null });
    expect(valuation([], 50).byClass).toEqual([]);
    // It gave them for all shares until some years ago.
    const once = rows.map((r) => (r.metric === 'eps_diluted' ? { ...r, period_end: r.period_end.replace('2025', '2021') } : r));
    expect(valuation(once, 50)).toMatchObject({ byClass: ['eps'], eps: null, epsBasis: null, priceToEarnings: null });
  });

  it('sees that the SEC’s data ends before the newest report', () => {
    const quarters = (...ends: string[]) => ends.map((end) => f('net_income', 'Q', end, 1));
    const year = f('net_income', 'FY', '2025-12-31', 1);
    const at = (rows: ReturnType<typeof quarters>, now: string) => behindSince(rows, Date.parse(now));
    const spring = [year, ...quarters('2025-12-31', '2026-03-31')];
    expect(at(spring, '2026-08-20')).toBeNull();
    expect(at(spring, '2026-08-28')).toBe('2026-03-31');
    // The next report is the year's, which may take longer.
    const autumn = [year, ...quarters('2026-06-30', '2026-09-30')];
    expect(at(autumn, '2027-04-05')).toBeNull();
    expect(at(autumn, '2027-04-12')).toBe('2026-09-30');
    // Foreign companies report once a year.
    expect(at([year], '2027-05-10')).toBeNull();
    expect(at([year], '2027-05-20')).toBe('2025-12-31');
    expect(at([], '2027-05-20')).toBeNull();
  });

  it('takes the last year when it is newer than the last quarter', () => {
    const later = [...rows, f('eps_diluted', 'FY', '2026-12-31', 9, 'USD/shares')];
    expect(valuation(later, 45)).toMatchObject({ epsBasis: 'FY', eps: 9, priceToEarnings: 5 });
  });
});
