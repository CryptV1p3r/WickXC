---
paths:
  - "apps/web/src/market/**"
  - "apps/web/secFeeds.ts"
  - "apps/web/feedHttp.ts"
  - "apps/web/sec-companies.json"
  - "apps/web/scripts/sec-companies.ts"
  - "apps/web/e2e/{sec,fundamentals.spec}.ts"
  - "packages/sdk-ts/src/market/sec.ts"
  - "packages/sdk-python/src/quantterminal/sec.py"
  - "schemas/sec/**"
  - "fixtures/fundamentals/**"
  - "scripts/reference/fundamentals_fixtures.py"
---

# Company fundamentals

Paths that start with `src/` or `e2e/` are in `apps/web`.

* Source: the SEC's EDGAR, keyless. `companyfacts/CIK##########.json` is everything one company ever reported in XBRL. It answers no page of
  another site, so the app's own server asks (`secFeeds.ts`, `/feeds/sec/companies.json` and `/feeds/sec/company/<ten digits>.json`), reads the
  document and hands on only the figures. The desktop shell has no server: it keeps the file import.
* `data.sec.gov` (the figures) answers a program that names nobody, `www.sec.gov` (the list of companies) refuses it with a 403. So the app brings a
  copy of the list, `sec-companies.json`, largest company first, and `SecFeeds` asks for today's only when `QT_SEC_USER_AGENT` sets a name and an
  address. Renew the copy with `pnpm --filter @quantterminal/web companies`. Never write a person's address into the code, nor pretend to be a browser.
* The SEC allows ten requests a second and shuts an address out for some ten minutes after too many: `SecFeeds` asks one thing after another and
  leaves a host alone after a 403 or 429.
* A 404 is an answer: funds and some foreign companies file no figures (`value: null` with a time).
* The reader exists twice, `parseSecCompanyFacts` (TypeScript, also run by the server) and `parse_sec_companyfacts` (Python). Both must give the
  rows of `fixtures/fundamentals`; change the generator, both readers and `schemas/sec/concepts.json` together. The made-up companies show only
  what was thought of: after a change, run both over some hundred real documents and compare (not committed, they are the companies' own).
* How a report is read: a fiscal year only from an annual form and 350 to 380 days; a quarter from 75 to 125 days, or the difference of two
  year-to-date figures of one concept, since no report states a fourth quarter and cash flows come for the year so far. The latest filing wins, but a
  difference takes both sides as of the same time, or a restated year minus unrestated quarters gives a quarter that never was. Figures no report
  states have the source `sec-edgar-calculated`.
* Splits are found where a later report restates most average share counts by a ratio of whole numbers (or the EPS, for companies that give their
  shares by class); EPS and shares are then in today's shares. Between a split and the next report the price is split and the figures are not, so
  P/E and market cap are off by the ratio. The date under the market cap says how old the count is.
* A company that moves under a new holding company files under a new number and its history stays under the old one (Exxon in 2026):
  `schemas/sec/predecessors.json`. Add a pair only when both documents give the same figures for the same periods.
* The first concept that has a period wins, with these exceptions, all found in real reports: a later report's revenue; net interest plus other income
  where a bank's revenue is only its fees; a capital expenditure that is a small part of another concept's comes last, and one that is under 1 % of a
  utility's or oil producer's assets is left out; bonds that are more than what was borrowed are added to it.
* Reports have slips: figures a thousand times too large or small, a year's figure dated as the fourth quarter. Both are mended (`Facts.of`,
  `periodsOf`). A wrong figure is worse than none: where the data cannot tell, leave it out.
* The SEC's data leaves out what is given by class of shares (Visa, Hershey, Berkshire: no EPS or share count) and lags half a year or more for
  about one company in twenty. The tab says both (`byClass`, `behindSince`). A figure more than `STALE_DAYS` older than the newest report is not used.
* `valuation` leaves out market cap, P/E and P/S when the figures are not in USD or the form is a 20-F: a US price there can be of a depositary
  receipt for several shares. EPS is the reported year's when it has just ended, else the sum of the last four quarters.
* What the SEC gives goes into the lake through `planFundamentals`, which changes only rows whose source starts with `sec-edgar`: imported figures
  stay. The tab reads the lake, so it works without a connection.
* The price is the newest of the chart (when it shows that company), stored bars of the share and the close in the `usmarket` file of iShares.
  `shareOf` says which perps of builder dexes follow a share: a ticker such as `GOLD` or `CL` is also a commodity's name there.
* Tests: `installSec` (`e2e/sec.ts`) answers with the made-up companies. A spec that opens the tab installs it, or the run asks the SEC. Never commit a
  downloaded document.
