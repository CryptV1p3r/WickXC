---
paths:
  - "apps/web/e2e/**"
  - "apps/web/playwright.config.ts"
---

# Browser tests

Paths that start with `src/` or `e2e/` are in `apps/web`.

* Playwright runs latency-gated specs (`screener.spec.ts`, < 50 ms scans) in the
  `chrome-timed` project, after every other spec and alone: next to the agent spec's Python
  subprocesses and the alert spec's OMS the best repeat scan measured 61 ms, alone 25–31 ms.
* Shell: E2E specs drive the UI through `apps/web/e2e/shell.ts` (`pickTool`, `pickSymbol`, `pickTimeframe`, `pickLayout`,
  `setIndicators`, `setSync`, `openPanel`, `resizePanel`, `openDataMenu`). Status lines (`status`, `lake-status`,
  `live-persisted`, …) live in the closed Data menu: `toHaveText` reads them, but `waitFor` needs `{ state: 'attached' }`.
  The right rail's `panel-book` is the order book, `panel-orderflow` the footprint and DOM ladder.
  The open right panel and its width persist (`qt.shell.right-panel`, `qt.shell.panel-widths`) and its rail button
  toggles, so after a reload use `openPanel`, never a bare click.
* E2E: an init script (`page.addInitScript`) runs before `document.documentElement` exists; an error there skips the rest of it
  silently. Keep what it records on `window`.
* E2E on a phone: a box goes on rolling after `drag`, and Chrome takes a tap in that time to stop it and sends no click. Wait for the
  box's `scrollend` before the next tap (`fundamentals.spec.ts`).
* Breaking a part on purpose (`broken-panels.spec.ts`): the spec makes the browser refuse one attribute (`breakAt(page, 'data-testid=risk-panel')`), so
  React fails while it draws that element and the app needs no switch for it. Every button on the right rail is tried by itself; a new dock tab,
  window or phone page needs a line in its list. What breaks in the first second after its boundary opened is tried again unseen, so wait it out
  before you break something that a fresh start does not bring back, such as an open menu.
* A word after `playwright test` is looked for in the whole path of a spec, so `home` picks every one of them in a checkout under `/home`: write `home.spec`.
  More than Playwright's own two workers on four cores make specs time out while the page still says "Opening your workspace…".
* Playwright screenshots land in `apps/web/e2e/screenshots/` (`QT_SCREENSHOT_DIR`).
