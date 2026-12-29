---
paths:
  - "apps/web/src/calendar/**"
  - "apps/web/calendarFeeds.ts"
  - "apps/web/feedHttp.ts"
  - "apps/web/feedsPlugin.ts"
  - "apps/web/e2e/calendar.ts"
  - "apps/web/e2e/calendar.spec.ts"
---

# Economic calendar

Paths that start with `src/` or `e2e/` are in `apps/web`.

* No source lets a page of another site read it, so the app's own server asks them (`calendarFeeds.ts`, `/feeds/calendar/<id>.json`, in
  `vite` and `vite preview`). The page sends an id and never an address. The desktop shell has no server: it keeps the file import.
* Sources (`src/calendar/sources.ts`), all keyless: the statistical offices and central banks, for dates, actual and previous figures.
  No source gives forecasts, so their column shows only while an imported event has one. The keyless BLS API answers 25 requests a day
  per address (a cloud container shares its address with others): every BLS series goes into one request. `mannersOf` holds these limits for all pages together, so never fetch a source beside `CalendarFeeds`.
* `www.bls.gov` refuses programs (403 with a note on its policy), so its release dates are typed into `blsSchedule.ts` from the schedule
  it announces each autumn. The table ends in December 2027: add the next year then. Do not send a browser's User-Agent instead.
* The rate decisions of the central banks of the UK, Canada, Japan, Australia and Switzerland are typed into `bankSchedule.ts` too, dates only, from
  the address beside each. They end in December 2027 as well: add the next year then. The Bank of Japan sets no
  time (`noFixedTime`: the row says `~03:00`). The Fed's calendar feed lists a new year late (nothing of 2027 on 29 December 2026), so its decisions
  stand there too and fill in after the feed's last meeting. Its meeting of October 2027 is on strategy and decides no rate.
* `Http` (`feedHttp.ts`, shared with the SEC's figures) follows a redirect only within the same site and stops reading at 12 MB: an answer must not lead the server to the OMS or
  another address on the computer it runs on. Texts of a source reach the page as text, never as HTML.
* BEA's API needs a key, its files do not. `NipaDataM.txt` is 37 MB, sorted by series code: `lastLines` finds a code by halving the file with
  range requests, and reads it again only when `Last-Modified` changes.
* Never load, bundle or show Forex Factory's data: its notices allow no republishing. Versions before 2026-12-29 read its weekly export;
  `withdrawExport` (`sync.ts`) runs when the lake opens and deletes what they stored. Keep it while people may still update from those.
* Every event is an entry of `INDICATORS` (`indicators.ts`): the title in its office's release calendar, the series and how it becomes
  the quoted figure (change on the month, on the year, in thousands). `lag` says which period comes out when. A central bank's decision is an event of its own even when its calendar lists only coming ones. Without a series an event
  shows no figures (press conference, minutes, Beige Book). An indicator whose office lists no date for it cannot be shown (Canada's new house prices).
* A figure belongs to an event only if its period is the one due then (`periodAt`, `isOut`): offices answer with last month's until the
  new one is there, and a wrong actual is worse than none. `plan` is a pure function of the stored events and the answers; test there.
* Left out because of their terms, or because they failed: TradingView and Nasdaq (terms), FRED (a key, and terms against storing), DBnomics (weeks behind),
  Census's API (a key), EIA (refuses scripts).
* Live events have ids that start with `live:` and a source of their own. `plan` changes and removes only those, never an imported event, so one
  release can stand twice when a FRED file is imported.
* Tests: made-up answers in the shape of the real ones in `src/calendar/samples.ts` and `e2e/calendar.ts`. Never commit a downloaded one. A spec
  that opens the calendar calls `installCalendar`, or the run asks the real offices; it also sets the page's clock, which `{ clock: false }` leaves alone.
* To see it with the real sources behind this container's proxy: `NODE_USE_ENV_PROXY=1 node node_modules/vite/bin/vite.js preview` in `apps/web`
  (Node's `fetch` ignores the proxy otherwise, and every source says it could not be reached).
