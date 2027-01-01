---
paths:
  - "apps/web/src/{heatmap,market,coins}/**"
  - "apps/web/feedsPlugin.ts"
  - "apps/web/coin-icons.lock.json"
  - "apps/web/scripts/**"
  - "apps/web/e2e/feeds.ts"
  - "packages/sdk-ts/src/market/**"
---

# Heatmaps, company names and coin icons

Paths that start with `src/` or `e2e/` are in `apps/web`.

* Heatmap sources (`src/heatmap/feeds.ts`, `packages/sdk-ts/src/market/quotes.ts`), all keyless: CoinGecko `/coins/markets`
  for coins and `/rwas/markets?asset_type=stock|etf` for tokenized shares and funds (prices, changes over
  five windows); the holdings files of iShares index funds for members, sectors, weights and closing prices. CoinGecko allows a few
  requests a minute per address: `MarketFeeds` asks one at a time, waits after a 429 and keeps every answer on the device, so
  never call CoinGecko next to it. A quote without a 24 h change is a token nobody trades: its price is months old (`isLive`).
* The app uses CoinGecko's free API while it is free and noncommercial, and keeps to rules that are easy to break:
  no requests on a timer (opening a map and the refresh button only), the linked credit "Powered by CoinGecko API" beside its
  figures at 14 px or more (`CoinGeckoCredit.tsx`, also in the saved picture and the screener), answers only encrypted on the
  device (`sealed.ts`) and deleted after 24 h (`watchExpiry`), nothing of it in a lake (`MarketStore` refuses and deletes rows
  whose source is `coingecko`), and none of its logos, which need its paid plan.
* iShares answers no other site's pages, so the app's own server fetches its files (`apps/web/feedsPlugin.ts`, `/feeds/ishares/*`,
  in `vite` and `vite preview`; the desktop shell has none and offers a file import). They are for personal use: never commit a
  real one. The plain address can be a session behind what it gives with a `?day=` query; the server asks both, so two sessions
  are often known at once, and `ClosesStore` keeps up to 26 on the device. Two closes colour the members without a live price
  (`closingChange`, which leaves out a change that is a split).
* The screener's market caps of coins come from the crypto map's kept answers (`coinsFor` in `keep.ts`) and go into the scan as
  a bound parameter (`runScreen`'s `coins`). Python does the same with `screener.run(..., coins=)` and `screen --coin-caps`.
* The heatmap is one canvas. Tests read `data-tiles`, `data-picked`, `data-zoom` and the table view, not pixels. E2E specs answer
  its sources with `installFeeds` (`e2e/feeds.ts`), made-up figures in the shape of the real answers.
* Company names (`useCompany`, `src/heatmap/companies.ts`) come from answers the heatmap has kept, never from a request
  of their own: the watchlist, the search and the legend must not spend CoinGecko's few requests.
* Coin icons: `<PairMark instrument="BTCUSDT@binance" />` (`src/coins`) shows the coin with its quote asset on the
  corner, a currency's flag, or two letters when no icon is known. `src/coins/coins.webp` and `sheet.json` are generated
  by `node scripts/coin-icons.ts` in `apps/web` (needs Chrome; `--preview DIR` writes a labelled sheet) from the packages
  pinned by integrity in `coin-icons.lock.json`. Look at the preview after adding a ticker: icon sets reuse tickers for
  other coins, so doubtful ones are left out and show letters. The licences ship in `public/licenses/icons.txt`.
