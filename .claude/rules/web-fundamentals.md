---
paths:
  - "apps/web/src/market/**"
  - "apps/web/secFeeds.ts"
  - "apps/web/feedHttp.ts"
  - "apps/web/e2e/{sec,fundamentals.spec}.ts"
  - "packages/sdk-ts/src/market/sec.ts"
  - "packages/sdk-python/src/quantterminal/sec.py"
  - "schemas/sec/**"
  - "fixtures/fundamentals/**"
  - "scripts/reference/fundamentals_fixtures.py"
---

# Company fundamentals

Paths that start with `src/` or `e2e/` are in `apps/web`.

* Source: the SEC's EDGAR, keyless. `company_tickers_exchange.json` lists the companies (largest first), `companyfacts/CIK##########.json` is
  everything one company ever reported in XBRL. It answers no page of another site, so the app's own server asks (`secFeeds.ts`,
  `/feeds/sec/companies.json` and `/feeds/sec/company/<ten digits>.json`), reads the document and hands on only the figures. The desktop shell has
  no server: it keeps the file import.
* The SEC allows ten requests a second and shuts an address out for some ten minutes after too many: `SecFeeds` asks one thing after another and
  leaves it alone after a 403 or 429. It asks clients to name themselves: `QT_SEC_USER_AGENT` sets a name and an address, the default names
  nobody. Never write a person's address into the code.
* A 404 is an answer: funds and some foreign companies file no figures (`value: null` with a time).
* The reader exists twice, `parseSecCompanyFacts` (TypeScript, also run by the server) and `parse_sec_companyfacts` (Python). Both must give the
  rows of `fixtures/fundamentals`; change the generator, both readers and `schemas/sec/concepts.json` together.
* How a report is read: a fiscal year only from an annual form and 350 to 380 days; a quarter from 75 to 125 days, or the difference of two
  year-to-date figures of one concept, since no report states a fourth quarter and cash flows come for the year so far. The latest filing wins, but a
  difference takes both sides as of the same time, or a restated year minus unrestated quarters gives a quarter that never was. Figures no report
  states have the source `sec-edgar-calculated`.
* Splits are found where a later report restates an average share count by a round ratio; EPS and shares are then in today's shares. Between a split
  and the next report the price is split and the figures are not, so P/E and market cap are off by the ratio.
* `valuation` leaves out market cap, P/E and P/S when the figures are not in USD or the form is a 20-F: a US price there can be of a depositary
  receipt for several shares. Berkshire's figures are per class A share, 1,500 of class B.
* What the SEC gives goes into the lake through `planFundamentals`, which changes only rows whose source starts with `sec-edgar`: imported figures
  stay. The tab reads the lake, so it works without a connection.
* The price is the newest of the chart (when it shows that company), stored bars of the share and the close in the `usmarket` file of iShares.
  `shareOf` says which perps of builder dexes follow a share: a ticker such as `GOLD` or `CL` is also a commodity's name there.
* Tests: `installSec` (`e2e/sec.ts`) answers with the made-up companies. A spec that opens the tab installs it, or the run asks the SEC. Never commit a
  downloaded document.
