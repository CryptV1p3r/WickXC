/**
 * The daily loss limit, the largest order and the stop of an account, against a real
 * `quantterminal-oms` with its paper venue: set and refused in the app, reached by a falling
 * market, pressed on a computer and on a phone. Every outcome is read back from the OMS.
 */

import { expect, type Page, test } from '@playwright/test';

import { PHONE } from './fingers.ts';
import { SCREENSHOT_DIR, market } from './fixtures.ts';
import { startOms, type Oms } from './oms.ts';
import { signInOms } from './shell.ts';

interface Bracket {
  order: { order_id: string };
  state: string;
  terminal: boolean;
  position: number;
}
interface Safeguards {
  daily_loss_limit: number | null;
  max_order_value: number | null;
  simulated_pnl: number;
  stopped: { by: string; until: number | null; close_positions: boolean } | null;
}

const rows = market().filter((r) => r.symbol === 'BTCUSDT');
const last = rows.at(-1)?.close ?? 0;
const tick = (price: number) => Number((Math.round(price * 10) / 10).toFixed(1));
let oms: Oms;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  // A market for each test, so that they can run side by side.
  oms = await startOms({ name: 'safeguards', instruments: ['BTC-USDT', 'ETH-USDT', 'SOL-USDT'] });
});
test.afterAll(async () => oms.stop());

const bracketsOf = (account: string, active = true) => oms.request<Bracket[]>('GET', `/v1/brackets?account_id=${account}&active=${active}&limit=50`);
const safeguardsOf = (account: string) => oms.request<Safeguards>('GET', `/v1/accounts/${account}/safeguards`);
const book = (symbol: string, mid: number) => oms.book(symbol, [[tick(mid - 0.1), 50]], [[tick(mid + 0.1), 50]]);

/** A buy of `qty`, at the market or waiting under it, with its stop and target far away. */
async function buy(account: string, symbol: string, mid: number, qty: number, waits = false) {
  return oms.request<Bracket>('POST', '/v1/brackets', {
    ...{ account_id: account, venue: 'paper', symbol, side: 'BUY', entry_type: waits ? 'LIMIT' : 'MARKET', entry_price: tick(waits ? mid * 0.9 : mid), qty },
    take_profit_legs: [{ target_price: tick(mid * 1.5), qty_fraction: 1 }],
    stop_loss_leg: { stop_price: tick(mid * 0.5) },
  });
}

async function open(page: Page, account: string, input = page.locator('input[type=file]').first()) {
  await page.addInitScript((name) => window.localStorage.setItem('qt.trade.account', name), account);
  await page.goto('/');
  await input.setInputFiles({ name: 'market.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rows)) });
  await expect(page.getByTestId('chart-pane')).toHaveAttribute('data-bars', String(rows.length));
}

const guard = (page: Page) => page.getByTestId('account-guard');
const toast = (page: Page) => page.getByTestId('alert-toast');

test('the largest order refuses what is bigger, on the ticket and on the chart', async ({ page }) => {
  await book('BTC-USDT', last);
  await open(page, 'size');
  await page.getByTestId('trade-button').click();
  await expect(guard(page)).toHaveCount(0);
  await signInOms(page, oms.url, oms.token);
  await expect(page.getByTestId('guard-loss-limit')).toHaveText('None');
  await expect(page.getByTestId('guard-largest-order')).toHaveText('None');

  await page.getByTestId('guard-limits').click();
  const save = page.getByTestId('limits-save');
  await page.getByTestId('limit-order').fill('a lot');
  await expect(save).toBeDisabled();
  await page.getByTestId('limit-order').fill('1,000');
  await expect(page.getByTestId('limit-order-note')).toHaveText('Orders worth more than $1,000.00 are refused.');
  await page.getByTestId('limit-loss').fill('250');
  await expect(page.getByTestId('limit-loss-note')).toHaveText(/^Once the account has lost \$250\.00 in a day/);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/limits-dialog.png` });
  await save.click();
  await expect(page.getByTestId('limits-dialog')).toHaveCount(0);
  await expect(page.getByTestId('guard-largest-order')).toHaveText('$1,000.00');
  await expect(page.getByTestId('guard-loss-limit')).toHaveText('$250.00');
  expect(await safeguardsOf('size')).toMatchObject({ daily_loss_limit: 250, max_order_value: 1000, stopped: null });

  // From the chart and from the ticket: too big goes nowhere, small enough is bought.
  await page.getByTestId('quick-qty').fill(String(Math.ceil((1500 / last) * 1000) / 1000));
  await page.getByTestId('quick-buy').click();
  await expect(toast(page)).toHaveText(/^The buy order was not placed: this order is worth \$1,[45]\d\d\.\d\d, more than the largest one allowed \(\$1,000\.00\)$/);
  await page.getByTestId('trade-target').fill(String(tick(last * 1.1)));
  await page.getByTestId('trade-stop').fill(String(tick(last * 0.9)));
  await page.getByTestId('trade-submit').click();
  await expect(page.getByTestId('trade-message')).toHaveText(/more than the largest one allowed/);
  expect(await bracketsOf('size', false)).toEqual([]);
  await page.getByTestId('trade-qty').fill(String(Math.floor((500 / last) * 1000) / 1000));
  await page.getByTestId('trade-submit').click();
  await expect(page.getByTestId('trade-bracket')).toHaveCount(1);

  // Emptied, a limit is gone and the other one stays.
  await page.getByTestId('guard-limits').click();
  await expect(page.getByTestId('limit-order')).toHaveValue('1000');
  await page.getByTestId('limit-order').fill('');
  await page.getByTestId('limits-save').click();
  await expect(page.getByTestId('guard-largest-order')).toHaveText('None');
  expect(await safeguardsOf('size')).toMatchObject({ daily_loss_limit: 250, max_order_value: null });
});

test('the stop cancels and closes everything, or keeps the positions, until trading is resumed', async ({ page }) => {
  await book('BTC-USDT', last);
  await open(page, 'halt');
  await signInOms(page, oms.url, oms.token);
  const quick = page.getByTestId('quick-order');
  await expect(quick).toHaveAttribute('data-state', 'instant');
  await buy('halt', 'BTC-USDT', last, 0.01);
  await buy('halt', 'BTC-USDT', last, 0.01, true);
  await expect(page.getByTestId('order-tag')).toHaveCount(6);

  // Asked first, and nothing happens on a no.
  await page.getByTestId('quick-stop').click();
  const question = page.getByTestId('order-question');
  await expect(question).toContainText('This cancels 1 waiting order, closes 1 position at the market and refuses new orders for account halt until you resume.');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/stop-question.png` });
  await page.getByTestId('order-question-no').click();
  expect((await safeguardsOf('halt')).stopped).toBeNull();
  expect(await bracketsOf('halt')).toHaveLength(2);

  // Keeping the positions takes back what waits and leaves the stop and target on.
  await page.getByTestId('trade-button').click();
  await page.getByTestId('guard-stop').click();
  await page.getByTestId('order-question-second').click();
  await expect(guard(page)).toHaveAttribute('data-stopped', 'user');
  await expect(page.getByTestId('guard-stopped')).toHaveText(/Open positions keep their stops and targets\.$/);
  await expect(page.getByTestId('trade-bracket')).toHaveCount(1);
  expect((await bracketsOf('halt')).map((b) => b.position)).toEqual([0.01]);
  await expect(quick).toHaveAttribute('data-state', 'stopped');
  await expect(page.getByTestId('trade-submit')).toBeDisabled();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/stop-kept.png` });
  // The OMS refuses too, whoever asks.
  await expect(buy('halt', 'BTC-USDT', last, 0.01)).rejects.toThrow(/trading on this account is stopped/);

  // What was kept is closed after all, and a reload changes nothing.
  await page.getByTestId('guard-close-all').click();
  await expect(question).toContainText('This closes 1 position at the market');
  await page.getByTestId('order-question-yes').click();
  await expect(page.getByTestId('trade-bracket')).toHaveCount(0);
  await expect(page.getByTestId('guard-close-all')).toHaveCount(0);
  expect(await bracketsOf('halt')).toEqual([]);

  await page.getByTestId('guard-resume').click();
  await expect(guard(page)).toHaveAttribute('data-stopped', 'no');
  await expect(quick).toHaveAttribute('data-state', 'instant');
  await page.getByTestId('quick-buy').click();
  await expect(page.getByTestId('trade-bracket')).toHaveCount(1);

  // The palette stops too.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('stop trading');
  await page.keyboard.press('Enter');
  await page.getByTestId('order-question-yes').click();
  await expect(guard(page)).toHaveAttribute('data-stopped', 'user');
  await expect.poll(async () => (await bracketsOf('halt')).length).toBe(0);
});

test('the daily loss limit closes everything as the market falls, and nothing opens until the next day', async ({ page }) => {
  await book('ETH-USDT', 2000);
  await open(page, 'loss');
  await signInOms(page, oms.url, oms.token);
  await page.getByTestId('trade-button').click();
  await oms.request('PUT', '/v1/accounts/loss/safeguards', { daily_loss_limit: 100, max_order_value: null });
  // Told over the stream: nobody touched this page.
  await expect(page.getByTestId('guard-loss-limit')).toHaveText('$100.00');
  await buy('loss', 'ETH-USDT', 2000, 1);
  await buy('loss', 'ETH-USDT', 2000, 1, true);
  await expect(page.getByTestId('trade-bracket')).toHaveCount(2);

  await book('ETH-USDT', 1950);
  await oms.trade('ETH-USDT', 1950);
  await expect(page.getByTestId('guard-today')).toHaveText(/^−\$5\d\.\d\d$/);
  await expect(guard(page)).toHaveAttribute('data-stopped', 'no');
  await book('ETH-USDT', 1895);
  await oms.trade('ETH-USDT', 1895);
  await expect(guard(page)).toHaveAttribute('data-stopped', 'daily_loss');
  await expect(page.getByTestId('guard-stopped')).toHaveText(/^The daily loss limit was reached with −\$10\d\.\d\d today\. .* new orders start again at 00:00 UTC/);
  await expect(page.getByTestId('trade-bracket')).toHaveCount(0);
  expect(await bracketsOf('loss')).toEqual([]);
  await expect(page.getByTestId('guard-resume')).toHaveCount(0);
  await expect(page.getByTestId('guard-stop')).toHaveCount(0);
  // Its notice outlasts those of the orders that ended with it.
  await expect(page.getByTestId('kept-toast')).toHaveText(/^Daily loss limit reached \(−\$10\d\.\d\d\)\. No new orders until 00:00 UTC/);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/daily-loss-reached.png` });

  // A higher limit does not bring the day back.
  await page.getByTestId('guard-limits').click();
  await expect(page.getByTestId('limits-dialog')).toContainText('A new limit does not end today’s stop.');
  await page.getByTestId('limit-loss').fill('5000');
  await page.getByTestId('limits-save').click();
  await expect(page.getByTestId('guard-loss-limit')).toHaveText('$5,000.00');
  await expect(guard(page)).toHaveAttribute('data-stopped', 'daily_loss');
  await expect(buy('loss', 'ETH-USDT', 1895, 1)).rejects.toThrow(/daily loss limit is reached/);
});

test('a limit under what the day has lost already is refused in the dialog', async ({ page }) => {
  await book('SOL-USDT', 100);
  await buy('under', 'SOL-USDT', 100, 10);
  await expect.poll(async () => (await bracketsOf('under'))[0]?.position).toBe(10);
  await book('SOL-USDT', 95);
  await oms.trade('SOL-USDT', 95);
  await open(page, 'under');
  await signInOms(page, oms.url, oms.token);
  await page.getByTestId('trade-button').click();
  await page.getByTestId('guard-limits').click();
  await page.getByTestId('limit-loss').fill('20');
  await page.getByTestId('limits-save').click();
  await expect(page.getByTestId('limits-error')).toHaveText(/^today's loss is \$5\d\.\d\d already/);
  expect(await bracketsOf('under')).toHaveLength(1);
});

test.describe('on a phone', () => {
  test.use(PHONE);

  test('the trade page starts with the limits and the stop', async ({ page }) => {
    await book('BTC-USDT', last);
    await open(page, 'phone-halt', page.locator('[data-testid=empty-state] input[type=file]'));
    await page.getByTestId('phone-more').tap();
    await page.getByTestId('tools-sheet').getByTestId('oms-menu').tap();
    await page.getByTestId('oms-url').fill(oms.url);
    await page.getByTestId('oms-token').fill(oms.token);
    await page.getByTestId('oms-sign-in').tap();
    await expect(page.getByTestId('oms-sign-in')).toHaveCount(0);
    await page.getByTestId('phone-back').tap();
    await buy('phone-halt', 'BTC-USDT', last, 0.01);
    await expect(page.getByTestId('order-tag').first()).toBeVisible();
    await page.getByTestId('phone-more').tap();
    await page.getByTestId('tools-sheet').getByTestId('tool-trade').tap();
    await expect(guard(page)).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-guard.png` });

    await page.getByTestId('guard-limits').tap();
    await page.getByTestId('limit-loss').fill('300');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-limits.png` });
    await page.getByTestId('limits-save').tap();
    await expect(page.getByTestId('guard-loss-limit')).toHaveText('$300.00');

    await page.getByTestId('guard-stop').tap();
    await expect(page.getByTestId('order-question')).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-stop-question.png` });
    await page.getByTestId('order-question-yes').tap();
    await expect(guard(page)).toHaveAttribute('data-stopped', 'user');
    await expect.poll(async () => (await bracketsOf('phone-halt')).length).toBe(0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-stopped.png` });
    // Nothing is wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
