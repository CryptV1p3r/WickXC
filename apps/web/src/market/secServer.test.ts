import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import { parseSecCompanies, type SecCompanyFacts } from '@quantterminal/sdk';
import { describe, expect, it } from 'vitest';

import { COMPANIES_FILE, DEFAULT_AGENT, SecFeeds, serveSec } from '../../secFeeds.ts';
import { companiesFeed, companyFeed } from './secFeeds.ts';

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../fixtures/fundamentals/companies.json'), 'utf8')) as {
  directory: unknown;
  companies: { document: { cik: number }; earlier?: unknown; rows: unknown[] }[];
};
const cikOf = (i: number) => String(FIXTURE.companies[i]?.document.cik).padStart(10, '0');
const LNTN = cikOf(0);
const NOW = Date.parse('2026-12-16T12:00:00Z');

const OWN_AGENT = 'Test research test@example.com';

/** Stands in for the internet: an answer, or a status, by the end of the address. The list that the app brings along is the fixture's. */
function net(answers: Record<string, unknown>, agent?: string, copies: string[] = []) {
  const asked: { url: string; agent: string | null; at: number }[] = [];
  const clock = { now: NOW };
  const feeds = new SecFeeds(
    async (url, init = {}) => {
      asked.push({ url, agent: new Headers(init.headers).get('User-Agent'), at: clock.now });
      const answer = Object.entries(answers).find(([end]) => url.endsWith(end))?.[1];
      if (answer === undefined) throw new TypeError('fetch failed');
      if (typeof answer === 'number') return new Response('<html>', { status: answer });
      return answer instanceof Response ? answer : new Response(typeof answer === 'string' ? answer : JSON.stringify(answer));
    },
    agent,
    () => clock.now,
    async (ms) => {
      clock.now += ms;
    },
    async () => copies.shift() ?? JSON.stringify({ as_of: '2026-12-01', ...(FIXTURE.directory as object) }),
  );
  return { feeds, asked, clock, answers };
}

const COMPANIES = 'company_tickers_exchange.json';
const document = (i: number) => ({ [`CIK${cikOf(i)}.json`]: FIXTURE.companies[i]?.document });

describe('the server asking the SEC', () => {
  it('reads a company’s document, and says what it is', async () => {
    const { feeds, asked } = net(document(0));
    const answer = await feeds.get(LNTN);
    expect((answer.value as SecCompanyFacts).rows).toHaveLength(FIXTURE.companies[0]?.rows.length ?? -1);
    expect(asked).toEqual([{ url: `https://data.sec.gov/api/xbrl/companyfacts/CIK${LNTN}.json`, agent: DEFAULT_AGENT, at: NOW }]);
  });

  it('brings the list of companies along, and asks for today’s in the name its owner gave', async () => {
    const value = [{ symbol: 'LNTN', cik: LNTN }, { symbol: 'KTCR' }, { symbol: 'KTCR-B' }, { symbol: 'NRDV' }, { symbol: 'QBAY' }];
    const { feeds, asked } = net({ [COMPANIES]: FIXTURE.directory });
    expect(await feeds.get('companies')).toMatchObject({ at: Date.parse('2026-12-01'), error: null, value });
    expect(asked).toHaveLength(0);
    const own = net({ [COMPANIES]: FIXTURE.directory }, OWN_AGENT);
    expect(await own.feeds.get('companies')).toMatchObject({ at: NOW, error: null, value });
    expect(own.asked).toEqual([{ url: 'https://www.sec.gov/files/company_tickers_exchange.json', agent: OWN_AGENT, at: NOW }]);
  });

  it('falls back to the list it brought, and still asks for figures, where only the list is refused', async () => {
    const { feeds, asked } = net({ [COMPANIES]: 403, ...document(0) }, OWN_AGENT);
    expect(await feeds.get('companies')).toMatchObject({ at: Date.parse('2026-12-01'), error: 'SEC EDGAR takes no more requests from this address for some minutes', value: [{ symbol: 'LNTN' }, {}, {}, {}, {}] });
    expect(await feeds.get(LNTN)).toMatchObject({ error: null });
    await feeds.get('companies');
    expect(asked).toHaveLength(2);
  });

  it('says so when the list it brought cannot be read, and reads it again', async () => {
    const { feeds } = net({}, undefined, ['{"as_of":']);
    expect(await feeds.get('companies')).toEqual({ at: null, value: null, error: 'SEC EDGAR list of companies could not be read' });
    expect(await feeds.get('companies')).toMatchObject({ error: null });
  });

  it('puts a company under a new number together with its earlier reports', async () => {
    const quarry = FIXTURE.companies[3];
    const { feeds, asked } = net({ 'CIK0002115436.json': quarry?.document, 'CIK0000034088.json': quarry?.earlier });
    expect((await feeds.get('0002115436')).value).toMatchObject({ rows: { length: quarry?.rows.length } });
    expect(asked).toHaveLength(2);
    const alone = net({ 'CIK0002115436.json': quarry?.document, 'CIK0000034088.json': 404 });
    expect((await alone.feeds.get('0002115436')).error).toBeNull();
  });

  it('asks one thing after another, never more than ten a second, and nothing twice at once', async () => {
    const { feeds, asked } = net({ ...document(0), ...document(1), ...document(2) });
    await Promise.all([0, 1, 2, 0].map((i) => feeds.get(cikOf(i))));
    expect(asked).toHaveLength(3);
    for (const [i, a] of asked.entries()) if (i > 0) expect(a.at - (asked[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(100);
  });

  it('keeps an answer for six hours, and for a minute even when a newer one is wanted', async () => {
    const { feeds, asked, clock } = net(document(0));
    await feeds.get(LNTN);
    clock.now += 30_000;
    await feeds.get(LNTN, clock.now);
    expect(asked).toHaveLength(1);
    clock.now += 60_000;
    expect((await feeds.get(LNTN, clock.now)).at).toBe(clock.now);
    clock.now += 5 * 3_600_000;
    await feeds.get(LNTN);
    expect(asked).toHaveLength(2);
    clock.now += 2 * 3_600_000;
    await feeds.get(LNTN);
    expect(asked).toHaveLength(3);
  });

  it('knows a fund that files no figures from a failure', async () => {
    const { feeds, asked } = net({ 'CIK0000884394.json': 404 });
    expect(await feeds.get('0000884394')).toEqual({ at: NOW, value: null, error: null });
    await feeds.get('0000884394');
    expect(asked).toHaveLength(1);
    expect(await net({}).feeds.get(LNTN)).toEqual({ at: null, value: null, error: 'SEC EDGAR could not be reached' });
    expect((await net({ [COMPANIES]: 404 }, OWN_AGENT).feeds.get('companies')).error).toBe('SEC EDGAR answered with an error (404)');
    expect((await net({ [COMPANIES]: '<html>not today</html>' }, OWN_AGENT).feeds.get('companies')).error).toBe('SEC EDGAR sent something other than expected');
  });

  it('leaves the SEC alone for ten minutes once it refuses, and hands on what it had', async () => {
    const { feeds, asked, clock, answers } = net({ ...document(0), ...document(1) });
    await feeds.get(LNTN);
    clock.now += 7 * 3_600_000;
    Object.assign(answers, { [`CIK${LNTN}.json`]: 403 });
    const refused = await feeds.get(LNTN);
    expect(refused).toMatchObject({ at: NOW, error: 'SEC EDGAR takes no more requests from this address for some minutes' });
    expect(refused.value).not.toBeNull();
    clock.now += 9 * 60_000;
    expect((await feeds.get(cikOf(1))).error).toContain('no more requests');
    expect(asked).toHaveLength(2);
    clock.now += 2 * 60_000;
    expect((await feeds.get(cikOf(1))).error).toBeNull();
  });

  it('stays on the SEC’s own sites', async () => {
    const { feeds, asked } = net({ [COMPANIES]: new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:8710/v1/me' } }) }, OWN_AGENT);
    expect((await feeds.get('companies')).error).toBe('SEC EDGAR pointed to another address');
    expect(asked).toHaveLength(1);
  });

  it('answers only its own addresses', async () => {
    const { feeds, asked } = net(document(0));
    const serve = serveSec(feeds);
    const ask = (url: string, method = 'GET') =>
      new Promise<string>((resolve) => {
        const res = { setHeader: () => undefined, end: (body: string) => resolve(body) } as unknown as ServerResponse;
        serve({ url, method } as IncomingMessage, res, () => resolve('next'));
      });
    expect(companiesFeed().parse(await ask(companiesFeed().url.replace('/feeds', ''))).value).toHaveLength(5);
    expect(companyFeed(LNTN).parse(await ask(companyFeed(LNTN, NOW).url.replace('/feeds', ''))).value?.name).toBe('LANTERN HARBOR CORP');
    expect(asked).toHaveLength(1);
    for (const url of ['/sec/company/320193.json', '/sec/company/../../x.json', '/sec/company/0000320193.json?url=x', '/sec/other.json', '/calendar/bls.json', '/sec/companies.json/']) expect(await ask(url), url).toBe('next');
    expect(await ask('/sec/companies.json', 'POST')).toBe('next');
    expect(asked).toHaveLength(1);
  });
});

it('the list in the repository can be read, the largest companies first', () => {
  const list = parseSecCompanies(JSON.parse(readFileSync(COMPANIES_FILE, 'utf8')));
  expect(list.length).toBeGreaterThan(8_000);
  expect(list.slice(0, 50).map((c) => c.symbol)).toEqual(expect.arrayContaining(['AAPL', 'MSFT', 'BRK-B']));
  expect(list.find((c) => c.symbol === 'AAPL')).toEqual({ symbol: 'AAPL', cik: '0000320193', name: 'Apple Inc.', exchange: 'Nasdaq' });
});

it('the page says when no server of the app answers', () => {
  expect(() => companiesFeed().parse('<!doctype html>')).toThrow('live data needs the app’s own server');
  expect(() => companyFeed(LNTN).parse('{"at":null,"value":null,"error":"SEC EDGAR could not be reached"}')).toThrow('SEC EDGAR could not be reached');
  expect(companyFeed(LNTN).parse('{"at":5,"value":null,"error":null}')).toEqual({ at: 5, value: null, error: null });
});
