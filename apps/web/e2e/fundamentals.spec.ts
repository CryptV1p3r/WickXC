import { expect, test, type Page } from '@playwright/test';

import { fingersOn, PHONE } from './fingers.ts';
import { SCREENSHOT_DIR, swingDaily } from './fixtures.ts';
import { CLOSES, COMPANIES, figure, installSec, type SecSources } from './sec.ts';

const panel = (page: Page) => page.getByTestId('fundamentals-panel');
const column = (page: Page) => page.getByTestId('fundamentals-column');
const cells = (page: Page, metric: string) => page.locator(`[data-metric="${metric}"] td`);
const value = async (page: Page, metric: string, at = 0) => Number(await cells(page, metric).nth(at).getAttribute('data-value'));

async function open(page: Page): Promise<SecSources> {
  const sec = await installSec(page);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.getByTestId('panel-fundamentals').click();
  await expect(page.getByTestId('fundamentals-table')).toBeVisible();
  return sec;
}

async function find(page: Page, text: string): Promise<void> {
  await page.getByTestId('fundamentals-company').click();
  await page.getByTestId('fundamentals-search').fill(text);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('fundamentals-search')).toHaveCount(0);
}

test('fills itself with the reports of the largest company, at the last closing price', async ({ page }) => {
  const sec = await open(page);
  await expect(panel(page)).toHaveAttribute('data-symbol', 'LNTN');
  await expect(page.getByTestId('fundamentals-company')).toHaveText(/Lantern Harbor Corp\s*LNTN · Nasdaq/);
  await expect(column(page)).toHaveText(['FY2024Dec 2024', 'FY2023Dec 2023', 'FY2022Dec 2022', 'FY2021Dec 2021']);
  for (const metric of ['revenue', 'net_income', 'eps_diluted', 'total_liabilities', 'operating_cash_flow']) {
    expect(await value(page, metric), metric).toBe(figure('LNTN', metric, 'FY', '2024-12-31')?.value);
    expect(await value(page, metric, 3), metric).toBe(figure('LNTN', metric, 'FY', '2021-12-31')?.value);
  }
  expect(await value(page, 'revenue_growth')).toBeCloseTo((await value(page, 'revenue')) / (await value(page, 'revenue', 1)) - 1, 12);

  // Priced at the fund's close, over the last four quarters.
  const close = CLOSES.LNTN ?? 0;
  const quarters = ['2025-09-30', '2025-06-30', '2025-03-31', '2024-12-31'];
  const eps = quarters.reduce((sum, end) => sum + (figure('LNTN', 'eps_diluted', 'Q', end)?.value ?? NaN), 0);
  await expect(page.getByTestId('fundamentals-price')).toHaveText(close.toFixed(2));
  await expect(page.getByTestId('fundamentals-valuation')).toContainText('Close, Dec 23');
  await expect(page.getByTestId('fundamentals-pe')).toHaveText((close / eps).toFixed(1));
  await expect(page.getByTestId('fundamentals-valuation')).toContainText('12 months to Sep 2025');
  await expect(page.getByTestId('fundamentals-report')).toHaveText('Quarterly report of Nov 5, 2025');
  await expect(page.getByTestId('fundamentals-report')).toHaveAttribute('href', /^https:\/\/www\.sec\.gov\//);
  await expect(page.getByTestId('fundamentals-status')).toHaveText(/^Updated \d/);
  // Newer reports are due by now, and the SEC's data does not have them.
  await expect(page.getByTestId('fundamentals-behind')).toContainText('ends in Sep 2025');
  await expect(page.getByTestId('fundamentals-behind').getByRole('link')).toHaveAttribute('href', new RegExp(`^https://www\\.sec\\.gov/.*${COMPANIES[0]?.cik ?? ''}`));
  expect(sec.asked).toEqual(['companies', COMPANIES[0]?.cik]);
  await page.screenshot({ path: `${SCREENSHOT_DIR}/fundamentals.png` });

  // No report states a fourth quarter: it is the year less the quarters before it, and says so.
  await page.getByTestId('fundamentals-period-Q').click();
  await expect(column(page).first()).toHaveText('Sep 2025');
  await expect(column(page).first()).toHaveAttribute('title', 'Ended Sep 30, 2025');
  await expect(column(page)).toHaveCount(12);
  expect(await value(page, 'revenue')).toBe(figure('LNTN', 'revenue', 'Q', '2025-09-30')?.value);
  expect(await value(page, 'revenue', 3)).toBe(figure('LNTN', 'revenue', 'Q', '2024-12-31')?.value);
  await expect(cells(page, 'revenue').nth(0)).not.toHaveAttribute('data-calculated', '');
  await expect(cells(page, 'revenue').nth(3)).toHaveAttribute('data-calculated', '');
  await expect(page.getByTestId('fundamentals-note')).toContainText('no fourth quarter');
  await page.screenshot({ path: `${SCREENSHOT_DIR}/fundamentals-quarters.png` });
});

test('finds a company by its name or ticker, and remembers it', async ({ page }) => {
  await open(page);
  await page.getByTestId('fundamentals-company').click();
  await expect(page.getByTestId('fundamentals-option')).toHaveCount(COMPANIES.length);
  await page.getByTestId('fundamentals-search').fill('kettle');
  await expect(page.getByTestId('fundamentals-option')).toHaveText([/^(KT)?KTCRKettle/, /^(KT)?KTCR-BKettle/]);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(panel(page)).toHaveAttribute('data-symbol', 'KTCR-B');
  await expect(column(page).first()).toContainText('FY2024');
  expect(await value(page, 'revenue')).toBe(figure('KTCR', 'revenue', 'FY', '2025-01-04')?.value);

  // A foreign company: its own currency, no ratios to a price in dollars, one report a year.
  await find(page, 'nrdv');
  await expect(page.getByTestId('fundamentals-table')).toContainText('NOK');
  await expect(page.getByTestId('fundamentals-valuation')).toContainText('This company reports in NOK and its price is in USD');
  await expect(page.getByTestId('fundamentals-pe')).toHaveText('—');
  await page.getByTestId('fundamentals-period-Q').click();
  await expect(page.getByTestId('fundamentals-empty')).toContainText('No quarterly figures for NRDV');
  await page.getByRole('button', { name: 'Show annual figures' }).click();
  await expect(column(page).first()).toContainText('FY2024');

  // A bank that files under a new number since 2024 keeps its older years, and gives its share count by class only.
  await find(page, 'quarry bay');
  await page.getByTestId('fundamentals-period-FY').click();
  await expect(column(page)).toHaveText(['FY2024Dec 2024', 'FY2023Dec 2023', 'FY2022Dec 2022']);
  expect(await value(page, 'net_income', 2)).toBe(figure('QBAY', 'net_income', 'FY', '2022-12-31')?.value);
  await expect(page.getByTestId('fundamentals-by-class')).toContainText('market cap and P/S are missing');

  // A fund files no figures: that is an answer, not a failure. The page gives it once the lake is open, because an import may hold some.
  await find(page, 'quiet meadow');
  await expect(page.getByTestId('fundamentals-empty')).toContainText('The SEC has no financial statements of it', { timeout: 20_000 });
  await expect(page.getByTestId('fundamentals-status')).toHaveAttribute('data-failed', '0');

  await find(page, 'KTCR');
  // The panel was open, so it opens again.
  await page.reload();
  await expect(panel(page)).toHaveAttribute('data-symbol', 'KTCR');
});

test('follows the chart’s company and its price', async ({ page }) => {
  await open(page);
  const bars = swingDaily(1500).map((b) => ({ ...b, symbol: 'KTCR', venue: 'nyse', ts_open: b.ts_open + 700 * 86_400_000 }));
  await page.getByTestId('file-input').setInputFiles({ name: 'ktcr.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bars)) });
  await expect(panel(page)).toHaveAttribute('data-symbol', 'KTCR');
  await expect(page.getByTestId('fundamentals-price')).toHaveText((bars.at(-1)?.close ?? 0).toFixed(2));
  await expect(page.getByTestId('fundamentals-valuation')).toContainText('On the chart');
  // Another company can be looked at beside the chart.
  await find(page, 'lantern');
  await expect(panel(page)).toHaveAttribute('data-symbol', 'LNTN');
  await expect(page.getByTestId('fundamentals-valuation')).toContainText('Close, Dec 23');
});

test('shows a new report as it comes out, and the saved figures without a connection', async ({ page }) => {
  const sec = await installSec(page);
  sec.day = '2025-08-31';
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.getByTestId('panel-fundamentals').click();
  await page.getByTestId('fundamentals-period-Q').click();
  await expect(column(page).first()).toHaveText('Jun 2025');
  sec.day = '9999-12-31';
  await page.getByTestId('fundamentals-refresh').click();
  await expect(column(page).first()).toHaveText('Sep 2025');
  // The lake opens beside the page; the figures are in it once the import is ready.
  await expect(page.getByTestId('fundamentals-import')).toBeEnabled({ timeout: 30_000 });

  sec.down = true;
  await page.getByTestId('fundamentals-refresh').click();
  await expect(page.getByTestId('fundamentals-status')).toHaveAttribute('data-failed', '2');
  await expect(column(page).first()).toHaveText('Sep 2025');
  await page.getByTestId('fundamentals-status').click();
  await expect(page.getByText('could not be reached').first()).toBeVisible();
  await page.keyboard.press('Escape');
  // The panel was open, so it opens again.
  await page.reload();
  await expect(panel(page)).toHaveAttribute('data-symbol', 'LNTN');
  await expect(page.getByTestId('fundamentals-table')).toBeVisible();
});

test('says when the SEC cannot be reached, and tries again', async ({ page }) => {
  const sec = await installSec(page);
  sec.down = true;
  await page.goto('/');
  await page.getByTestId('panel-fundamentals').click();
  await expect(page.getByTestId('fundamentals-empty')).toContainText('SEC EDGAR could not be reached');
  sec.down = false;
  await page.getByTestId('fundamentals-retry').click();
  await expect(panel(page)).toHaveAttribute('data-symbol', 'LNTN');
  await expect(page.getByTestId('fundamentals-table')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use(PHONE);

  test('the table scrolls under its first column', async ({ page }) => {
    await installSec(page);
    await page.goto('/');
    await page.getByTestId('phone-more').tap();
    await page.getByTestId('tools-sheet').getByTestId('tool-fundamentals').tap();
    const table = page.getByTestId('fundamentals-table');
    await expect(table).toBeVisible();
    await page.getByTestId('fundamentals-period-Q').tap();
    await expect(column(page)).toHaveCount(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const name = page.locator('[data-metric="revenue"] th');
    const before = await name.boundingBox();
    const cell = cells(page, 'revenue').first();
    const from = await cell.boundingBox();
    // The table rolls on after the swipe, and a tap in that time only stops it, as on every phone.
    const still = page.getByTestId('fundamentals-scroll').evaluate((box) => new Promise<void>((done) => box.addEventListener('scrollend', () => done(), { once: true })));
    await (await fingersOn(page)).drag([330, 500], [130, 500]);
    await still;
    await expect.poll(async () => (await cell.boundingBox())?.x).toBeLessThan((from?.x ?? 0) - 100);
    expect((await name.boundingBox())?.x).toBe(before?.x);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/phone-fundamentals.png` });
    await page.getByTestId('fundamentals-company').tap();
    await page.getByTestId('fundamentals-search').fill('kettle');
    await page.getByTestId('fundamentals-option').first().tap();
    await expect(panel(page)).toHaveAttribute('data-symbol', 'KTCR');
  });
});
