/**
 * The first tour and the help page: the tour is offered to somebody new, each of its steps ends by
 * itself once it is done on the real app (a real `quantterminal-oms` takes the paper trade), and
 * the help page answers a search and opens what an answer is about. On a computer and on a phone.
 */

import { expect, type Page, test } from '@playwright/test';

import { PHONE, restingBox } from './fingers.ts';
import { market, SCREENSHOT_DIR } from './fixtures.ts';
import { startOms, type Oms } from './oms.ts';
import { openIndicators, pickSymbol, signInOms } from './shell.ts';

const rows = market();
const last = rows.filter((r) => r.symbol === 'BTCUSDT').at(-1)?.close ?? 0;
let oms: Oms;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  oms = await startOms({ name: 'tour', instruments: ['BTC-USDT'] });
  await oms.book('BTC-USDT', [[Number((last - 0.5).toFixed(1)), 50]], [[Number((last + 0.5).toFixed(1)), 50]]);
});
test.afterAll(async () => oms.stop());

const card = (page: Page) => page.getByTestId('tour');
const step = async (page: Page, name: string, side?: string) => {
  await expect(card(page)).toHaveAttribute('data-step', name);
  if (side !== undefined) await expect(card(page)).toHaveAttribute('data-side', side);
};
const openBars = (page: Page) =>
  page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name: 'market.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rows)) });
/** The ring lies around the control. */
async function rings(page: Page, testId: string) {
  await expect
    .poll(async () => {
      const [ring, control] = [await page.getByTestId('tour-ring').boundingBox(), await page.getByTestId(testId).first().boundingBox()];
      return ring !== null && control !== null && [ring.x - control.x, ring.y - control.y].every((d) => Math.abs(d + 4) < 1.5) && Math.abs(ring.width - control.width - 8) < 1.5;
    })
    .toBe(true);
}

test('somebody new takes the tour: a market, an indicator, a paper trade', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('qt.trade.account', 'tour'));
  await page.goto('/');
  await expect(page.getByTestId('empty-state')).toContainText('Welcome to WickXC', { timeout: 20_000 });
  await page.screenshot({ path: `${SCREENSHOT_DIR}/tour-welcome.png` });
  await page.getByTestId('empty-tour').click();

  await step(page, 'symbol', 'below');
  await expect(card(page)).toBeFocused();
  await expect(card(page)).toContainText('Pick a market');
  await expect(page.getByTestId('tour-count')).toHaveText('1 of 3');
  await expect(page.getByTestId('tour-next')).toHaveText('Skip');
  await rings(page, 'symbol-search');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/tour-symbol.png` });
  // Windows and menus have the screen for themselves.
  await page.getByTestId('symbol-search').click();
  await step(page, 'symbol', 'hidden');
  await expect(card(page)).toBeHidden();
  await page.keyboard.press('Escape');
  await step(page, 'symbol', 'below');

  // Bars on the chart: the step is done.
  await openBars(page);
  await step(page, 'indicator', 'below');
  await expect(page.getByTestId('tour-count')).toHaveText('2 of 3');
  await rings(page, 'indicators-button');
  await pickSymbol(page, 'BTCUSDT@binance');
  await step(page, 'indicator');
  // A reload goes on where the tour was, and the bars that load are not taken for a new market.
  await page.reload();
  await step(page, 'indicator', 'below');
  await openIndicators(page);
  await page.locator('[data-testid="indicator-option"][data-indicator="ema"]').click();
  await expect(card(page)).toBeHidden();
  await page.keyboard.press('Escape');

  await step(page, 'trade', 'below');
  await expect(card(page)).toContainText('Sign in to trade on paper');
  await expect(card(page).getByTestId('copy-line')).toContainText('cat ~/.quantterminal/oms.token');
  await rings(page, 'oms-menu');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/tour-sign-in.png` });
  await signInOms(page, oms.url, oms.token);
  await expect(card(page)).toContainText('Place a paper trade');
  await rings(page, 'quick-order');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/tour-trade.png` });
  await page.getByTestId('quick-buy').click();

  await step(page, 'end', 'below');
  await expect(card(page)).toContainText('Your trade is on the chart');
  await expect(page.getByTestId('chart-pane')).toHaveAttribute('data-orders', '3');
  await rings(page, 'help-button');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/tour-end.png` });
  await page.getByTestId('tour-help').click();
  await expect(page.getByTestId('help-page')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('help-page')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('the tour can be skipped, closed and started again', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('empty-tour').click();
  await page.getByTestId('tour-close').click();
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId('empty-state')).toContainText('Nothing charted yet');
  await expect(page.getByTestId('empty-tour')).toHaveCount(0);

  await openBars(page);
  await expect(page.getByTestId('chart-pane')).toBeVisible();
  await page.getByTestId('help-button').click();
  await page.getByTestId('help-tour').click();
  await expect(page.getByTestId('help-page')).toHaveCount(0);
  await step(page, 'symbol', 'below');
  // There is a market already: going on is the main button now, not a skip.
  await expect(page.getByTestId('tour-next')).toHaveText('Next');
  // Behind a page the control is out of sight, so the card waits at the bottom and offers the way back.
  await page.getByTestId('help-button').click();
  await step(page, 'symbol', 'docked');
  await expect(page.getByTestId('tour-ring')).toHaveCount(0);
  await page.getByTestId('tour-chart').click();
  await step(page, 'symbol', 'below');
  await page.getByTestId('tour-next').click();
  await step(page, 'indicator');
  await page.getByTestId('tour-next').click();
  await step(page, 'trade');
  await page.getByTestId('tour-next').click();
  await step(page, 'end');
  await expect(card(page)).toContainText('You finished the tour');
  await card(page).focus();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await page.getByTestId('palette-input').fill('tour');
  await page.keyboard.press('Enter');
  await step(page, 'symbol');
});

test('the help page answers a search and opens what an answer is about', async ({ page }) => {
  await page.goto('/');
  await openBars(page);
  await expect(page.getByTestId('chart-pane')).toBeVisible();
  await page.getByTestId('chart-pane').hover();
  await page.keyboard.press('?');
  const help = page.getByTestId('help-page');
  await expect(help).toBeVisible();
  await expect(page.getByTestId('page-tab')).toContainText('Help');
  await expect(page.getByTestId('help-search')).toBeFocused();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/help.png` });
  await expect(help.getByTestId('shortcut').first()).toBeAttached();

  // A group of the list on the left.
  await page.getByTestId('help-go-trouble').click();
  await expect(help.locator('[data-topic="server"]')).toBeInViewport();

  await page.getByTestId('help-search').fill('stop loss');
  await expect(help.locator('[data-topic="orders"]')).toBeVisible();
  await expect(help.locator('[data-topic="heatmap"]')).toHaveCount(0);
  await page.getByTestId('help-search').fill('xyzzy');
  await expect(page.getByTestId('help-none')).toContainText('No answer mentions “xyzzy”');
  await expect(help.getByTestId('help-topic')).toHaveCount(0);

  const open = async (query: string, topic: string) => {
    if ((await help.count()) === 0) await page.getByTestId('help-button').click();
    await page.getByTestId('help-search').fill(query);
    await help.locator(`[data-topic="${topic}"]`).getByTestId('help-open').click();
  };
  await open('indicators', 'indicators');
  await expect(page.getByTestId('indicator-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await open('backtest', 'tester');
  await expect(page.getByTestId('dock')).toHaveAttribute('data-tab', 'tester');
  await expect(help).toHaveCount(0);
  await open('calendar', 'calendar');
  await expect(page.getByTestId('page')).toHaveAttribute('data-page', 'calendar');
  await open('price alert', 'price-alerts');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await open('token', 'sign-in');
  await expect(page.getByTestId('oms-panel')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use(PHONE);

  test('the tour and the help', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('qt.trade.account', 'phone-tour'));
    await page.goto('/');
    await expect(page.getByTestId('empty-state')).toContainText('Welcome to WickXC', { timeout: 20_000 });
    await page.getByTestId('empty-tour').tap();
    await step(page, 'symbol', 'above');
    await rings(page, 'phone-symbol');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-tour-symbol.png` });
    await openBars(page);
    await step(page, 'indicator', 'above');
    await rings(page, 'phone-more');
    await page.getByTestId('phone-symbol').tap();
    await page.locator('[data-testid="symbol-option"][data-instrument="BTCUSDT@binance"]').first().tap();
    // The sheet covers the card, and the ring goes to the tile.
    await page.getByTestId('phone-more').tap();
    await restingBox(page.getByTestId('tools-sheet'));
    await expect(card(page)).toBeHidden();
    await rings(page, 'indicators-button');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-tour-tools.png` });
    await page.getByTestId('indicators-button').tap();
    await page.locator('[data-testid="indicator-option"][data-indicator="ema"]').tap();
    await page.goBack();
    await step(page, 'trade', 'above');

    await rings(page, 'phone-trade');
    await page.getByTestId('phone-trade').tap();
    await rings(page, 'trade-connect-oms-button');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-tour-sign-in.png` });
    await page.getByTestId('trade-connect-oms-button').tap();
    await page.getByTestId('oms-url').fill(oms.url);
    await page.getByTestId('oms-token').fill(oms.token);
    await page.getByTestId('oms-sign-in').tap();
    await expect(card(page)).toContainText('You are signed in');
    await rings(page, 'phone-back');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-tour-signed-in.png` });
    await page.getByTestId('phone-back').tap();
    await rings(page, 'trade-exits');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-tour-ticket.png` });
    await page.getByTestId('trade-exits').tap();
    await rings(page, 'trade-submit');
    await page.getByTestId('trade-submit').tap();
    await step(page, 'end');
    await expect(card(page)).toContainText('Your trade is on the chart');
    await page.getByTestId('tour-chart').tap();
    await rings(page, 'phone-more');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-tour-end.png` });
    await page.getByTestId('tour-help').tap();
    await expect(page.getByTestId('phone-page')).toHaveAttribute('data-page', 'help');
    await expect(card(page)).toHaveCount(0);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-help.png` });
    // The back button of the phone leads out again.
    await page.goBack();
    await expect(page.getByTestId('help-page')).toHaveCount(0);
    // The tour is over, and the tools have the help from now on.
    await page.getByTestId('phone-more').tap();
    await restingBox(page.getByTestId('tools-sheet'));
    await page.getByTestId('tool-help').tap();
    await page.getByTestId('help-search').fill('risk');
    await page.locator('[data-topic="risk"]').getByTestId('help-open').tap();
    await expect(page.getByTestId('phone-page')).toHaveAttribute('data-page', 'risk');
    await page.goBack();
    await expect(page.getByTestId('help-page')).toBeVisible();
  });
});
