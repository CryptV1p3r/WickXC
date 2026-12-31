/**
 * What is left when a part of the page breaks: every panel, chart, window and page is broken here in
 * turn, and the rest has to go on. The app knows nothing about it. `breakable` makes the browser refuse
 * one attribute, so React fails in the middle of drawing the element that carries it, as it would over
 * a mistake in that component.
 */

import { expect, type Locator, type Page, test } from '@playwright/test';

import { PHONE } from './fingers.ts';
import { market, SCREENSHOT_DIR } from './fixtures.ts';
import { type Oms, startOms } from './oms.ts';
import { openIndicators, openPage, openPanel, pickLayout, pickSymbol, signInOms } from './shell.ts';

interface Breakable {
  /** `attribute=value` to how many more times it fails. */
  broken: Map<string, number>;
  closing: boolean;
}

const breakable = (page: Page) =>
  page.addInitScript(() => {
    const state: Breakable = { broken: new Map(), closing: false };
    Object.assign(window, state);
    const fail = (key: string) => {
      const { broken } = window as unknown as Breakable;
      const left = broken.get(key) ?? 0;
      if (left <= 0) return;
      broken.set(key, left - 1);
      throw new Error(`Broken on purpose: ${key}`);
    };
    const { setAttribute, toggleAttribute } = Element.prototype;
    Element.prototype.setAttribute = function (name, value) {
      fail(`${name}=${value}`);
      setAttribute.call(this, name, value);
    };
    Element.prototype.toggleAttribute = function (name, force) {
      fail(name);
      return toggleAttribute.call(this, name, force);
    };
    // What a chart does as it goes: it stops watching its size.
    const { observe, disconnect } = ResizeObserver.prototype;
    const ofCharts = new WeakSet<ResizeObserver>();
    ResizeObserver.prototype.observe = function (target, options) {
      if (target.closest('[data-testid="chart-pane"]') !== null) ofCharts.add(this);
      observe.call(this, target, options);
    };
    ResizeObserver.prototype.disconnect = function () {
      disconnect.call(this);
      if ((window as unknown as Breakable).closing && ofCharts.has(this)) throw new Error('Broken on purpose: closing');
    };
  });

const breakAt = (page: Page, key: string, times = 1_000) => page.evaluate(([k, n]) => (window as unknown as Breakable).broken.set(k, n) && undefined, [key, times] as const);
const repair = (page: Page) =>
  page.evaluate(() => {
    const state = window as unknown as Breakable;
    state.broken.clear();
    state.closing = false;
  });

async function loadMarket(page: Page) {
  await breakable(page);
  await page.goto('/');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'market.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(market())) });
  await expect(page.getByTestId('chart-pane')).toHaveAttribute('data-bars', '600');
}

const stopped = (page: Page, part?: string) => (part === undefined ? page.getByTestId('stopped') : page.locator(`[data-testid="stopped"][data-part="${part}"]`));

/** The first test id among the contents of `place`, which is what gets broken. */
async function markOf(place: Locator): Promise<string> {
  let mark: string | null = null;
  await expect.poll(async () => (mark = await place.evaluate((el) => el.querySelector('[data-testid]')?.getAttribute('data-testid') ?? null))).not.toBeNull();
  return mark ?? '';
}

/** The chart answers: the legend follows the pointer to another bar. */
async function expectChartAlive(page: Page) {
  const surface = page.getByTestId('chart-surface').first();
  await expect(surface.locator('canvas').first()).toBeVisible();
  const box = await surface.boundingBox();
  if (box === null) throw new Error('no chart');
  const legend = page.getByTestId('legend-close').first();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  const before = await legend.textContent();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect(legend).not.toHaveText(before ?? '');
}

test('a chart that breaks leaves the others, and comes back', async ({ page }) => {
  await loadMarket(page);
  await pickLayout(page, '4');
  await expect(page.getByTestId('chart-pane')).toHaveCount(4);

  // One chart breaks while it changes to another market.
  await page.getByTestId('grid-cell').nth(1).click({ position: { x: 20, y: 20 } });
  await breakAt(page, 'data-series=ETHUSDT@binance 1m');
  await pickSymbol(page, 'ETHUSDT@binance');
  const cell = page.getByTestId('grid-cell').nth(1);
  await expect(cell.getByTestId('stopped')).toContainText('This chart stopped working');
  await expect(page.getByTestId('chart-pane')).toHaveCount(3);
  await expectChartAlive(page);
  await cell.getByTestId('stopped-details').locator('summary').click();
  await expect(cell.getByTestId('stopped-message')).toHaveText('Broken on purpose: data-series=ETHUSDT@binance 1m');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-chart.png` });

  // It is still broken when it is opened again, and then the page can be loaded again.
  await cell.getByTestId('stopped-open').click();
  await expect(cell.getByTestId('stopped-reload')).toBeVisible();
  // Another market is the other way out.
  await pickSymbol(page, 'SOLUSDT@binance');
  await expect(cell.getByTestId('chart-pane')).toHaveAttribute('data-series', 'SOLUSDT@binance 1m');
  await pickSymbol(page, 'ETHUSDT@binance');
  await expect(cell.getByTestId('stopped')).toBeVisible();
  await repair(page);
  await cell.getByTestId('stopped-open').click();
  await expect(cell.getByTestId('chart-pane')).toHaveAttribute('data-series', 'ETHUSDT@binance 1m');
  await expect(stopped(page)).toHaveCount(0);

  // Among sixteen its button is on screen too.
  await pickLayout(page, '16');
  await breakAt(page, 'data-series=SOLUSDT@binance 1m');
  await pickSymbol(page, 'SOLUSDT@binance');
  await expect(cell.getByTestId('stopped-open')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('chart-pane')).toHaveCount(15);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-chart-of-16.png` });
});

test('what breaks once as it opens, or as it closes, is not noticed', async ({ page }) => {
  await loadMarket(page);
  await breakAt(page, 'data-testid=risk-panel', 1);
  await openPanel(page, 'risk');
  await expect(page.getByTestId('risk-panel')).toBeVisible();
  await expect(stopped(page)).toHaveCount(0);

  // Three charts go, and each fails at it.
  await pickLayout(page, '4');
  await expect(page.getByTestId('chart-pane')).toHaveCount(4);
  await page.waitForTimeout(1_100);
  await page.evaluate(() => ((window as unknown as Breakable).closing = true));
  await pickLayout(page, '1');
  await expect(page.getByTestId('chart-pane')).toHaveCount(1);
  await repair(page);
  await expect(stopped(page)).toHaveCount(0);
  await expect(page.getByTestId('chart-pane')).toHaveAttribute('data-bars', '600');
  await expectChartAlive(page);
});

test('every panel beside the chart breaks alone', async ({ page }) => {
  test.setTimeout(90_000);
  await loadMarket(page);
  const panel = page.getByTestId('module-panel');
  const ids = await page.locator('[data-testid="module-rail"] [data-testid^="panel-"]').evaluateAll((all) => all.map((el) => el.getAttribute('data-testid')?.slice('panel-'.length) ?? ''));
  expect(ids.length).toBeGreaterThan(14);
  for (const id of ids) {
    // The heatmap opens as a page.
    if (id === 'heatmap') continue;
    await test.step(id, async () => {
      await openPanel(page, id);
      await expect(panel).toHaveAttribute('data-module', id);
      const mark = await markOf(panel.locator('> :last-child'));
      await page.getByTestId(`panel-${id}`).click();
      await expect(panel).toHaveCount(0);

      await breakAt(page, `data-testid=${mark}`);
      await openPanel(page, id);
      await expect(panel.getByTestId('stopped')).toBeVisible();
      await expect(page.getByTestId('chart-pane')).toBeVisible();
      await repair(page);
      await panel.getByTestId('stopped-open').click();
      await expect(panel.getByTestId(mark).first()).toBeVisible();
      await expect(stopped(page)).toHaveCount(0);
      await page.getByTestId(`panel-${id}`).click();
    });
  }
  await expectChartAlive(page);
});

test('every tab under the chart breaks alone', async ({ page }) => {
  await loadMarket(page);
  const dock = page.getByTestId('dock');
  for (const [id, mark, part] of [
    ['tester', 'tester-panel', 'Strategy Tester'],
    ['agent', 'agent-panel', 'Chart → Backtest'],
    ['trade', 'trade-panel', 'Paper OMS'],
    ['replay', 'replay-panel', 'Replay'],
  ] as const) {
    await test.step(id, async () => {
      const button = page.getByTestId(`panel-${id}`);
      await breakAt(page, `data-testid=${mark}`);
      await button.click();
      await expect(stopped(page, part)).toBeVisible();
      if (id === 'trade') await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-trade.png` });
      await repair(page);
      await stopped(page, part).getByTestId('stopped-open').click();
      await expect(page.getByTestId(mark)).toBeVisible();
      await button.click();
      await expect(dock).toHaveCount(0);
    });
  }
  await expectChartAlive(page);
});

test('a page breaks alone, and the chart is behind it', async ({ page }) => {
  await loadMarket(page);
  for (const [id, mark, part] of [
    ['screener', 'screener-panel', 'Screener'],
    ['heatmap', 'heatmap-page', 'This page'],
    ['help', 'help-page', 'This page'],
  ] as const) {
    await test.step(id, async () => {
      await breakAt(page, `data-testid=${mark}`);
      await (id === 'help' ? page.getByTestId('help-button').click() : openPage(page, id));
      await expect(stopped(page, part)).toBeVisible();
      await page.getByTestId('symbol-tab').first().click();
      await expect(stopped(page)).toHaveCount(0);
      await expectChartAlive(page);
      await repair(page);
    });
  }
});

test('the bars around the chart break alone', async ({ page }) => {
  await loadMarket(page);
  // A menu leaves the toolbar it hangs on. It comes back shut, so what breaks in its first second, which is opened again unseen, would not show.
  await page.waitForTimeout(1_100);
  await breakAt(page, 'aria-expanded=true');
  await page.getByTestId('layout-button').click();
  await expect(stopped(page, 'The layout menu')).toBeVisible();
  await expect(page.getByTestId('symbol-search')).toBeVisible();
  await repair(page);
  await stopped(page).getByTestId('stopped-open').click();
  await pickLayout(page, '2v');
  await expect(page.getByTestId('chart-pane')).toHaveCount(2);

  // A button takes its bar along, and the change it stands for goes through.
  await breakAt(page, 'data-timeframe=5m');
  await page.getByTestId('timeframe-button').click();
  await page.getByTestId('timeframe-option-5m').click();
  await expect(stopped(page, 'The toolbar')).toBeVisible();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-toolbar.png` });
  await repair(page);
  await stopped(page).getByTestId('stopped-open').click();
  await expect(page.getByTestId('timeframe-button')).toHaveAttribute('data-timeframe', '5m');
  await expect(stopped(page)).toHaveCount(0);
});

test('a window that breaks closes and says so', async ({ page }) => {
  await loadMarket(page);
  const toast = page.getByTestId('alert-toast');
  for (const [mark, open, name] of [
    ['symbol-search-dialog', () => page.getByTestId('symbol-search').click(), 'The symbol search'],
    ['indicator-dialog', () => page.getByTestId('indicators-button').click(), 'The list of indicators'],
    ['command-palette', () => page.keyboard.press('Control+k'), 'The command palette'],
    ['chart-menu', () => page.getByTestId('chart-surface').click({ button: 'right', position: { x: 300, y: 200 } }), 'That menu'],
    [
      'chart-settings',
      async () => {
        await page.getByTestId('chart-surface').click({ button: 'right', position: { x: 300, y: 200 } });
        await page.getByTestId('menu-chart-settings').click();
      },
      'That window',
    ],
    [
      'tour',
      async () => {
        await page.getByTestId('help-button').click();
        await page.getByTestId('help-tour').click();
      },
      'The tour',
    ],
  ] as const) {
    await test.step(mark, async () => {
      await breakAt(page, `data-testid=${mark}`);
      await open();
      await expect(toast.last()).toContainText(`${name} stopped working and was closed`);
      await expect(page.getByTestId(mark)).toHaveCount(0);
      await expectChartAlive(page);
      await repair(page);
    });
  }
  // Nothing keeps it from opening the next time.
  await openIndicators(page);
});

test('an error in the app itself leaves a way back instead of an empty page', async ({ page }) => {
  await loadMarket(page);
  await pickSymbol(page, 'ETHUSDT@binance');
  await expect(page.getByTestId('chart-pane')).toHaveAttribute('data-series', 'ETHUSDT@binance 1m');
  await expect(page.getByTestId('lake-status')).toBeAttached();
  await breakAt(page, 'data-phone');
  const size = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(page.getByTestId('app-stopped')).toContainText('WickXC stopped working');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-app-phone.png` });
  await page.setViewportSize(size);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-app.png` });
  await page.getByTestId('app-reload').click();
  await expect(page.getByTestId('app-stopped')).toHaveCount(0);
  await expect(page.getByTestId('symbol-search')).toBeVisible();
});

test.describe('with an order server', () => {
  const rows = market().filter((r) => r.symbol === 'BTCUSDT');
  const last = rows.at(-1)?.close ?? 0;
  const tick = (price: number) => Number(price.toFixed(1));
  let oms: Oms;
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    oms = await startOms({ name: 'broken-panels', instruments: ['BTC-USDT'] });
  });
  test.afterAll(async () => oms.stop());

  test('a position is closed on the chart while the trade panel is broken, and a question nobody could read sends nothing', async ({ page }) => {
    const open = async () => (await oms.request<{ position: number }[]>('GET', '/v1/brackets?account_id=broken&active=true&limit=50')).map((b) => b.position);
    await page.addInitScript(() => window.localStorage.setItem('qt.trade.account', 'broken'));
    await loadMarket(page);
    await signInOms(page, oms.url, oms.token);
    await oms.book('BTC-USDT', [[tick(last - 0.5), 50]], [[tick(last + 0.5), 50]]);
    await oms.request('POST', '/v1/brackets', {
      account_id: 'broken',
      venue: 'paper',
      symbol: 'BTC-USDT',
      side: 'BUY',
      entry_type: 'LIMIT',
      entry_price: tick(last + 5),
      qty: 0.1,
      take_profit_legs: [{ target_price: tick(last * 1.02), qty_fraction: 1 }],
      stop_loss_leg: { stop_price: tick(last * 0.98) },
    });
    const position = page.locator('[data-testid=order-tag][data-part=position]');
    await expect(position).toBeVisible();

    // The ticket breaks: the position and the button that stops trading are still in the panel.
    await breakAt(page, 'data-testid=trade-submit');
    await page.getByTestId('panel-trade').click();
    await expect(stopped(page)).toContainText('The order ticket stopped working');
    await expect(page.getByTestId('trade-positions').locator('tbody tr')).toHaveCount(1);
    await expect(page.getByTestId('guard-stop')).toBeEnabled();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-ticket.png` });
    await page.getByTestId('panel-trade').click();
    await repair(page);

    // The whole panel breaks.
    await breakAt(page, 'data-testid=trade-panel');
    await page.getByTestId('panel-trade').click();
    await expect(stopped(page, 'Paper OMS')).toContainText('you can still close them on the chart');
    await expect(position).toBeVisible();

    await breakAt(page, 'data-testid=order-question');
    await position.getByTestId('order-close').click();
    await expect(page.getByTestId('alert-toast').last()).toContainText('The question could not be shown, so nothing was sent');
    expect(await open()).toEqual([0.1]);

    await repair(page);
    await position.getByTestId('order-close').click();
    await page.getByTestId('order-question-yes').click();
    await expect(position).toHaveCount(0);
    await expect.poll(open).toEqual([]);
    await expect(stopped(page, 'Paper OMS')).toBeVisible();
  });
});

test.describe('on a phone', () => {
  test.use(PHONE);

  test('a page that breaks keeps its header, and the chart stays', async ({ page }) => {
    test.setTimeout(60_000);
    await loadMarket(page);
    const shown = page.getByTestId('phone-page');
    const tool = async (id: string) => {
      await page.getByTestId('phone-more').tap();
      await page.getByTestId('tools-sheet').getByTestId(id).tap();
    };
    for (const [id, mark, part] of [
      ['tool-details', 'symbol-inspector', 'Symbol details'],
      ['tool-tester', 'tester-panel', 'Strategy tester'],
      ['tool-agent', 'agent-panel', 'Chart to backtest'],
      ['tool-trade', 'trade-panel', 'Trade'],
      ['tool-scripts', 'script-panel', 'Indicator editor'],
      ['tool-risk', 'risk-panel', 'Risk cockpit'],
    ] as const) {
      await test.step(id, async () => {
        await breakAt(page, `data-testid=${mark}`);
        await tool(id);
        await expect(shown.getByTestId('stopped')).toContainText(`${part} stopped working`);
        await expect(page.getByTestId('tools-sheet')).toHaveCount(0);
        if (id === 'tool-trade') await page.screenshot({ path: `${SCREENSHOT_DIR}/broken-phone.png` });
        await repair(page);
        await shown.getByTestId('stopped-open').tap();
        await expect(shown.getByTestId(mark)).toBeVisible();
        await page.getByTestId('phone-back').tap();
        await expect(shown).toHaveCount(0);
        await expect(page.getByTestId('chart-pane')).toBeVisible();
      });
    }
    // A page of the bar at the bottom keeps the bar, which leads to the others.
    await breakAt(page, 'data-testid=heatmap-page');
    await tool('tool-heatmap');
    await expect(shown.getByTestId('stopped')).toContainText('Markets stopped working');
    await shown.getByTestId('phone-tab-home').tap();
    await expect(shown.getByTestId('watchlist-row').first()).toBeVisible();
    // A sheet closes and says so.
    await page.goBack();
    await breakAt(page, 'data-testid=interval-sheet');
    await page.getByTestId('phone-interval').tap();
    await expect(page.getByTestId('alert-toast').last()).toContainText('That sheet stopped working and was closed');
    await expect(page.getByTestId('chart-pane')).toBeVisible();
  });
});
