import type { FundamentalRow, SecCompany } from '@quantterminal/sdk';
import { describe, expect, it } from 'vitest';

import { chosenCompany, CompanyList, fundPrice, newestPrice, shareOf } from './company.ts';
import { planFundamentals } from './planFundamentals.ts';

const listed: SecCompany[] = [
  ['NVDA', 'NVIDIA CORP', 'Nasdaq'],
  ['AAPL', 'Apple Inc.', 'Nasdaq'],
  ['BRK-B', 'BERKSHIRE HATHAWAY INC', 'NYSE'],
  ['BRK-A', 'BERKSHIRE HATHAWAY INC', 'NYSE'],
  ['KO', 'COCA COLA CO', 'NYSE'],
  ['APLE', 'Apple Hospitality REIT, Inc.', 'NYSE'],
  ['GOLD', 'GOLD.COM, INC.', 'NYSE'],
].map(([symbol = '', name = '', exchange = '']) => ({ symbol, cik: '0000000001', name, exchange }));
const list = new CompanyList(listed, ['SWING', 'AAPL']);

describe('the share behind a chart', () => {
  it('knows shares and perps that follow one from everything else', () => {
    expect(shareOf('AAPL@nasdaq', 'EQUITY')).toBe('AAPL');
    expect(shareOf('xyz:NVDA@hyperliquid', 'CRYPTO')).toBe('NVDA');
    expect(shareOf('xyz:NVDA@hyperliquid', null)).toBe('NVDA');
    for (const other of ['xyz:SP500', 'xyz:GOLD', 'xyz:EUR', 'flx:OIL', 'vntl:OPENAI', 'hyna:BTC', 'BTC']) expect(shareOf(`${other}@hyperliquid`, null), other).toBeNull();
    expect(shareOf('BTCUSDT@binance', 'CRYPTO')).toBeNull();
    expect(shareOf(null, null)).toBeNull();
  });
});

describe('the list of companies', () => {
  it('finds a company by its ticker first, then by its name, the larger first', () => {
    const found = (text: string) => list.search(text, 5).map((c) => c.symbol);
    expect(found('')).toEqual(['NVDA', 'AAPL', 'BRK-B', 'BRK-A', 'KO']);
    expect(found('brk.b')).toEqual(['BRK-B']);
    expect(found('apple')).toEqual(['AAPL', 'APLE']);
    expect(found('cola')).toEqual(['KO']);
    expect(found('ko')).toEqual(['KO']);
    expect(found('Berkshire')).toEqual(['BRK-B', 'BRK-A']);
    expect(found('swing')).toEqual(['SWING']);
    expect(found('zzzz')).toEqual([]);
  });

  it('lists an imported company once', () => {
    expect(list.imported.map((c) => [c.symbol, c.cik])).toEqual([
      ['SWING', null],
      ['AAPL', '0000000001'],
    ]);
  });
});

describe('the company on screen', () => {
  type Choice = Parameters<typeof chosenCompany>[1];
  const none: Choice = { charted: null, picked: null, instrument: null, last: null };
  const symbol = (choice: Partial<Choice>) => chosenCompany(list, { ...none, ...choice })?.symbol;

  it('is the chart’s, until another is picked', () => {
    expect(symbol({})).toBe('NVDA');
    expect(symbol({ last: 'KO' })).toBe('KO');
    expect(symbol({ charted: 'AAPL', last: 'KO' })).toBe('AAPL');
    const picked = { symbol: 'KO', instrument: 'AAPL@nasdaq' };
    expect(symbol({ charted: 'AAPL', instrument: 'AAPL@nasdaq', picked })).toBe('KO');
    // Another share on the chart is followed, a coin is not.
    expect(symbol({ charted: 'BRK.B', instrument: 'BRK.B@nyse', picked })).toBe('BRK-B');
    expect(symbol({ instrument: 'BTCUSDT@binance', picked })).toBe('KO');
    expect(chosenCompany(new CompanyList([], []), none)).toBeNull();
    expect(chosenCompany(new CompanyList([], ['SWING']), none)?.symbol).toBe('SWING');
  });
});

describe('the price of a share', () => {
  it('takes the newest one known', () => {
    const asOf = Date.UTC(2026, 11, 23);
    const fund = { fund: 'x', asOf, holdings: [{ symbol: 'BRK B', name: '', sector: '', weight: 0, value: null, price: 500 }] };
    const close = fundPrice(fund, 'BRK-B');
    expect(close).toEqual({ value: 500, at: Date.UTC(2026, 11, 23, 20), from: 'fund' });
    expect(fundPrice(fund, 'KO')).toBeNull();
    expect(fundPrice(null, 'KO')).toBeNull();
    const chart = { value: 510, at: Date.UTC(2026, 11, 24), from: 'chart' as const };
    expect(newestPrice([chart, null, close])).toBe(chart);
    expect(newestPrice([{ ...chart, at: Date.UTC(2020, 0, 1) }, close])).toBe(close);
    expect(newestPrice([null, null])).toBeNull();
  });
});

describe('what goes into the lake', () => {
  const row = (metric: string, end: string, value: number, source = 'sec-edgar'): FundamentalRow => ({ symbol: 'ONE', cik: '0000000001', metric, fiscal_year: 2025, fiscal_period: 'FY', period_end: end, value, unit: 'USD', form: '10-K', filed: '2026-02-01', source });

  it('writes what is new or changed, drops what the SEC no longer gives, and leaves imported figures alone', () => {
    const stored = [row('revenue', '2025-12-31', 10), row('revenue', '2024-12-31', 9), row('net_income', '2025-12-31', 3, 'my-file'), row('capex', '2025-12-31', 1), row('equity', '2020-12-31', 7, 'my-file')];
    const fresh = [row('revenue', '2025-12-31', 10), row('revenue', '2024-12-31', 8), row('net_income', '2025-12-31', 4), row('cash', '2025-12-31', 2, 'sec-edgar-calculated')];
    expect(planFundamentals(stored, fresh)).toEqual({ write: [fresh[1], fresh[3]], remove: [stored[3]] });
    expect(planFundamentals(fresh, fresh)).toEqual({ write: [], remove: [] });
  });
});
