/** Which company a chart is of, finding one by its name or ticker, and the price its figures are measured against. */

import type { FundHoldings, SecCompany } from '@quantterminal/sdk';

import { tickerOf } from '../heatmap/model.ts';

/** A company the tab can show. Without a `cik` its figures came from a file. */
export interface Company {
  symbol: string;
  cik: string | null;
  /** Its name, or the ticker again when only that is known. */
  name: string;
  exchange: string | null;
}

/** Perps of builder dexes that follow an index, a commodity or a currency. Some of these names are also the ticker of a company. */
const NOT_SHARES = new Set(
  (
    'ALUMINIUM ALUMINUM BRENT BRENTOIL CL COCOA COFFEE COPPER CORN COTTON GAS GOLD HO NATGAS NG OIL PALLADIUM PLATINUM RB SILVER SOY SOYBEAN SUGAR TTF URANIUM USOIL WHEAT WTI XAG XAU ' +
    'AUD CAD CHF CNH DXY EUR GBP INR JPY KRW MXN NZD ' +
    'DEFENSE DJI ENERGY H100 HSI JP225 KOSPI KR200 MAG7 NAS100 NDX NIKKEI R2K RUT SEMI SMALL2000 SP500 SPX UK100 US100 US30 US500 USBOND USTECH VIX VOL XYZ100'
  ).split(' '),
);
/** Builder dexes for coins and for companies that are not listed yet. */
const NOT_STOCK_DEXES = new Set(['hyna', 'mkts', 'vntl']);

/** The ticker of the share behind a chart (`AAPL@nasdaq`, or the perp `xyz:NVDA@hyperliquid`), or `null` when it shows something else. */
export function shareOf(instrument: string | null, assetClass: string | null): string | null {
  const symbol = instrument?.slice(0, instrument.lastIndexOf('@')) ?? '';
  const [, dex, coin] = /^([a-z0-9]+):([A-Za-z0-9.]+)$/.exec(symbol) ?? [];
  if (dex !== undefined && coin !== undefined) return NOT_STOCK_DEXES.has(dex) || NOT_SHARES.has(coin.toUpperCase()) ? null : coin.toUpperCase();
  return assetClass === 'EQUITY' && symbol !== '' ? symbol : null;
}

/** Companies by ticker, whatever its spelling (`BRK.B`, `BRK-B`). */
export class CompanyList {
  private readonly byTicker = new Map<string, Company>();

  /** `listed` with the largest first; `imported` are symbols with figures in the lake. */
  constructor(
    readonly listed: readonly SecCompany[],
    imported: readonly string[],
  ) {
    for (const c of listed) if (!this.byTicker.has(tickerOf(c.symbol))) this.byTicker.set(tickerOf(c.symbol), c);
    for (const symbol of imported) if (!this.byTicker.has(tickerOf(symbol))) this.byTicker.set(tickerOf(symbol), { symbol, cik: null, name: symbol, exchange: null });
    this.imported = imported.flatMap((s) => this.byTicker.get(tickerOf(s)) ?? []);
  }

  /** Those with figures in the lake. */
  readonly imported: readonly Company[];

  get(symbol: string | null): Company | null {
    return symbol === null ? null : (this.byTicker.get(tickerOf(symbol)) ?? null);
  }

  /** The best matches first, and among equals the larger company. Nothing typed gives the largest. */
  search(text: string, limit: number): Company[] {
    const query = text.trim().toLowerCase();
    const all = [...this.byTicker.values()];
    if (query === '') return all.slice(0, limit);
    const ticker = tickerOf(query);
    const rank = (c: Company): number => {
      const [symbol, name] = [tickerOf(c.symbol), c.name.toLowerCase()];
      if (ticker !== '' && symbol === ticker) return 0;
      if (name.startsWith(query)) return 1;
      if (ticker !== '' && symbol.startsWith(ticker)) return 2;
      if (name.split(/[\s.,&/-]+/).some((word) => word.startsWith(query))) return 3;
      return name.includes(query) ? 4 : 5;
    };
    return all
      .map((company, at) => ({ company, at, rank: rank(company) }))
      .filter((r) => r.rank < 5)
      .sort((a, b) => a.rank - b.rank || a.at - b.at)
      .slice(0, limit)
      .map((r) => r.company);
  }
}

export interface Choice {
  /** The ticker behind the active chart. */
  charted: string | null;
  /** What the user picked, and the chart that was open then. */
  picked: { symbol: string; instrument: string | null } | null;
  instrument: string | null;
  /** The last one picked on an earlier visit. */
  last: string | null;
}

/**
 * The company on screen: the chart's, unless another was picked since that chart was opened. A chart of
 * something else leaves the one before in place, and the first time there is the largest company.
 */
export function chosenCompany(list: CompanyList, { charted, picked, instrument, last }: Choice): Company | null {
  const own = list.get(charted);
  if (picked !== null && (picked.instrument === instrument || own === null)) return list.get(picked.symbol) ?? own;
  return own ?? list.get(last) ?? list.listed[0] ?? list.imported[0] ?? null;
}

// -- price -----------------------------------------------------------------------------------------

export interface SharePrice {
  value: number;
  /** Epoch ms of the price. */
  at: number;
  /** `chart` moves with the market, `bars` is the last stored one, `fund` the close in an index fund's daily file. */
  from: 'chart' | 'bars' | 'fund';
}

/** The closing price in the fund that holds the whole US market; its date is that of the session. */
export function fundPrice(fund: FundHoldings | null, symbol: string): SharePrice | null {
  const ticker = tickerOf(symbol);
  const price = fund?.holdings.find((h) => tickerOf(h.symbol) === ticker)?.price ?? null;
  return fund === null || fund.asOf === null || price === null ? null : { value: price, at: fund.asOf + SESSION_CLOSE_MS, from: 'fund' };
}
/** New York closes at 21:00 UTC in winter, an hour earlier in summer. */
const SESSION_CLOSE_MS = 20 * 3_600_000;

/** The newest of the prices known; of two as old, the first. */
export const newestPrice = (prices: readonly (SharePrice | null)[]): SharePrice | null => prices.reduce((best, p) => (p !== null && (best === null || p.at > best.at) ? p : best), null);
