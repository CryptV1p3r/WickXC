/**
 * The coins' market caps for the screener, from the answers of the crypto heatmap. They are handed to
 * a scan and never written to the lake: CoinGecko's figures stay encrypted and for a day at most.
 */

import type { MarketQuote, SnapshotRow } from '@quantterminal/sdk';

import { coinsFeed, marketFeeds } from './feeds.ts';

/** Pages of 250 the crypto heatmap asks for: the coins worth a tile. */
export const COIN_PAGES = 2;

/** One row per ticker, the larger of two coins that share one, in the form `parseCoinGeckoMarkets` gives. */
export function coinSnapshot(quotes: readonly MarketQuote[], at: number): SnapshotRow[] {
  const rows = new Map<string, SnapshotRow>();
  for (const q of quotes) {
    if (q.marketCap === null || q.marketCap <= 0 || (rows.get(q.symbol)?.weight ?? 0) >= q.marketCap) continue;
    rows.set(q.symbol, {
      universe: 'crypto',
      symbol: q.symbol,
      name: q.name,
      sector: 'Crypto',
      industry: null,
      weight: q.marketCap,
      price: q.price,
      change_pct: q.change['24h'],
      volume: q.volume,
      as_of: at,
      source: 'coingecko',
    });
  }
  return [...rows.values()];
}

/** The coins a screen may need, without asking CoinGecko; `undefined` when `plan` reads no market caps. */
export async function coinsFor(plan: { tables: readonly string[] }): Promise<SnapshotRow[] | undefined> {
  if (!plan.tables.includes('market_snapshot')) return undefined;
  const feeds = Array.from({ length: COIN_PAGES }, (_, i) => coinsFeed(i + 1));
  await Promise.all(feeds.map((feed) => marketFeeds.recall(feed)));
  const states = feeds.map((feed) => marketFeeds.read(feed));
  return coinSnapshot(
    states.flatMap((s) => s.value ?? []),
    states[0]?.at ?? 0,
  );
}
