/**
 * Stands in for the Fundamentals tab's sources: what the app's own server answers under
 * `/feeds/sec/`, read from the made-up reports in `fixtures/fundamentals`, and the fund's file that
 * gives a share's last close. A spec that opens the tab installs it, or the test would ask the SEC.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Page } from '@playwright/test';
import { parseSecCompanies, parseSecCompanyFacts, type FundamentalRow, type SecCompany } from '@quantterminal/sdk';

import { holdingsFile, type Member } from './feeds.ts';

interface Fact {
  filed: string;
}
interface Document {
  cik: number;
  facts: Record<string, Record<string, { units: Record<string, Fact[]> }>>;
}

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '../../../fixtures/fundamentals/companies.json'), 'utf8')) as { directory: { data: unknown[][] }; companies: { symbol: string; document: Document; earlier?: Document }[] };

/** Every company of the fixture, and a fund, which files no figures. */
export const COMPANIES: readonly SecCompany[] = parseSecCompanies({ ...FIXTURE.directory, data: [...FIXTURE.directory.data, [9990009, 'Quiet Meadow Index Trust', 'QMIT', 'NYSE']] });

const member = (symbol: string, name: string, close: number): Member => ({ symbol, name, sector: 'Industrials', close, before: close, shares: 10 });
export const CLOSES: Readonly<Record<string, number>> = { LNTN: 8.65, KTCR: 31.2, NRDV: 18.75 };
export const CLOSE_DAY = new Date(Date.UTC(2026, 11, 23));

/** What had been filed by `day`. */
function filedBy(document: Document, day: string): Document {
  const facts = Object.entries(document.facts).map(([taxonomy, concepts]) => [
    taxonomy,
    Object.fromEntries(Object.entries(concepts).map(([name, c]) => [name, { ...c, units: Object.fromEntries(Object.entries(c.units).map(([unit, list]) => [unit, list.filter((f) => f.filed <= day)])) }])),
  ]);
  return { ...document, facts: Object.fromEntries(facts) as Document['facts'] };
}

const factsOf = (symbol: string, day: string) => {
  const company = FIXTURE.companies.find((c) => c.symbol === symbol);
  return company === undefined ? null : parseSecCompanyFacts(filedBy(company.document, day), symbol, company.earlier === undefined ? null : filedBy(company.earlier, day));
};

/** The figures the tab must show for `symbol`. */
export function figure(symbol: string, metric: string, period: 'FY' | 'Q', end: string): FundamentalRow | undefined {
  return factsOf(symbol, '9999-12-31')?.rows.find((r) => r.metric === metric && r.fiscal_period === period && r.period_end === end);
}

export interface SecSources {
  /** What the page asked for, in order: `companies` or a company's number. */
  asked: string[];
  /** Reports filed after this day are not out yet. */
  day: string;
  /** Nothing answers any more. */
  down: boolean;
}

export async function installSec(page: Page): Promise<SecSources> {
  const sources: SecSources = { asked: [], day: '9999-12-31', down: false };
  await page.route('**/feeds/sec/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const id = /(companies|\d{10})\.json$/.exec(pathname)?.[1] ?? '';
    sources.asked.push(id);
    if (sources.down) return route.fulfill({ json: { at: null, value: null, error: 'SEC EDGAR could not be reached' } });
    const symbol = COMPANIES.find((c) => c.cik === id)?.symbol ?? '';
    return route.fulfill({ json: { at: Date.now(), value: id === 'companies' ? COMPANIES : factsOf(symbol, sources.day), error: null } });
  });
  await page.route('**/feeds/ishares/*.csv', (route) =>
    sources.down ? route.abort('internetdisconnected') : route.fulfill({ contentType: 'text/csv', body: holdingsFile(CLOSE_DAY, 'close', Object.entries(CLOSES).map(([symbol, close]) => member(symbol, symbol, close))) }),
  );
  return sources;
}
