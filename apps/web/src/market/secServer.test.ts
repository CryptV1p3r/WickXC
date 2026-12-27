import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

import type { SecCompanyFacts } from '@quantterminal/sdk';
import { describe, expect, it } from 'vitest';

import { DEFAULT_AGENT, SecFeeds, serveSec } from '../../secFeeds.ts';
import { companiesFeed, companyFeed } from './secFeeds.ts';

const FIXTURE = JSON.parse(readFileSync(join(import.meta.dirname, '../../../../fixtures/fundamentals/companies.json'), 'utf8')) as {
  directory: unknown;
  companies: { document: { cik: number }; rows: unknown[] }[];
};
const cikOf = (i: number) => String(FIXTURE.companies[i]?.document.cik).padStart(10, '0');
const LNTN = cikOf(0);
const NOW = Date.parse('2026-12-16T12:00:00Z');

/** Stands in for the internet: an answer, or a status, by the end of the address. */
function net(answers: Record<string, unknown>, agent?: string) {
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
  );
  return { feeds, asked, clock, answers };
}

const COMPANIES = 'company_tickers_exchange.json';
const document = (i: number) => ({ [`CIK${cikOf(i)}.json`]: FIXTURE.companies[i]?.document });

describe('the server asking the SEC', () => {
  it('reads the list and a company’s document, and says what it is', async () => {
    const { feeds, asked } = net({ [COMPANIES]: FIXTURE.directory, ...document(0) });
    expect(await feeds.get('companies')).toMatchObject({ at: NOW, error: null, value: [{ symbol: 'LNTN', cik: LNTN }, { symbol: 'KTCR' }, { symbol: 'KTCR-B' }, { symbol: 'NRDV' }] });
    const answer = await feeds.get(LNTN);
    expect((answer.value as SecCompanyFacts).rows).toHaveLength(FIXTURE.companies[0]?.rows.length ?? -1);
    expect(asked.map((a) => a.url)).toEqual(['https://www.sec.gov/files/company_tickers_exchange.json', `https://data.sec.gov/api/xbrl/companyfacts/CIK${LNTN}.json`]);
    expect(asked.every((a) => a.agent === DEFAULT_AGENT)).toBe(true);
    const own = net({ [COMPANIES]: FIXTURE.directory }, 'Test research test@example.com');
    await own.feeds.get('companies');
    expect(own.asked[0]?.agent).toBe('Test research test@example.com');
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
    expect((await net({ [COMPANIES]: 404 }).feeds.get('companies')).error).toBe('SEC EDGAR answered with an error (404)');
    expect((await net({ [COMPANIES]: '<html>not today</html>' }).feeds.get('companies')).error).toBe('SEC EDGAR sent something other than expected');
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
    const { feeds, asked } = net({ [COMPANIES]: new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:8710/v1/me' } }) });
    expect((await feeds.get('companies')).error).toBe('SEC EDGAR pointed to another address');
    expect(asked).toHaveLength(1);
  });

  it('answers only its own addresses', async () => {
    const { feeds, asked } = net({ [COMPANIES]: FIXTURE.directory, ...document(0) });
    const serve = serveSec(feeds);
    const ask = (url: string, method = 'GET') =>
      new Promise<string>((resolve) => {
        const res = { setHeader: () => undefined, end: (body: string) => resolve(body) } as unknown as ServerResponse;
        serve({ url, method } as IncomingMessage, res, () => resolve('next'));
      });
    expect(companiesFeed().parse(await ask(companiesFeed().url.replace('/feeds', ''))).value).toHaveLength(4);
    expect(companyFeed(LNTN).parse(await ask(companyFeed(LNTN, NOW).url.replace('/feeds', ''))).value?.name).toBe('LANTERN HARBOR CORP');
    expect(asked).toHaveLength(2);
    for (const url of ['/sec/company/320193.json', '/sec/company/../../x.json', '/sec/company/0000320193.json?url=x', '/sec/other.json', '/calendar/bls.json', '/sec/companies.json/']) expect(await ask(url), url).toBe('next');
    expect(await ask('/sec/companies.json', 'POST')).toBe('next');
    expect(asked).toHaveLength(2);
  });
});

it('the page says when no server of the app answers', () => {
  expect(() => companiesFeed().parse('<!doctype html>')).toThrow('live data needs the app’s own server');
  expect(() => companyFeed(LNTN).parse('{"at":null,"value":null,"error":"SEC EDGAR could not be reached"}')).toThrow('SEC EDGAR could not be reached');
  expect(companyFeed(LNTN).parse('{"at":5,"value":null,"error":null}')).toEqual({ at: 5, value: null, error: null });
});
