/** The SEC's figures as this app's own server hands them out (`secFeeds.ts` beside `vite.config.ts`), and what the page keeps of them. */

import type { SecCompany, SecCompanyFacts } from '@quantterminal/sdk';

import type { FeedAnswer } from '../calendar/sources.ts';
import type { Feed } from '../heatmap/feeds.ts';

const HOUR = 3_600_000;
/** New listings and tickers: once a day. */
export const SEC_COMPANIES_TTL_MS = 24 * HOUR;
/** Reports come four times a year, but nobody says on which day. */
export const SEC_COMPANY_TTL_MS = 6 * HOUR;

/** Said where the page is served by something other than the app's own server. */
const NO_SERVER = 'live data needs the app’s own server';

/** What the server said. */
export interface SecAnswer<T> {
  /** When the SEC was asked, epoch ms. */
  at: number;
  value: T;
  /** Why it could not be asked again since. */
  error: string | null;
}

function read<T>(body: string): SecAnswer<T> {
  let answer: FeedAnswer;
  try {
    answer = JSON.parse(body) as FeedAnswer;
  } catch {
    throw new Error(NO_SERVER);
  }
  const { at, value, error } = answer;
  if (at === null) throw new Error(error ?? 'no answer');
  return { at, value: value as T, error };
}

const query = (after: number | null): string => (after === null ? '' : `?after=${after}`);

/** Every company the SEC lists with a ticker, the largest first. */
export const companiesFeed = (after: number | null = null): Feed<SecAnswer<SecCompany[]>> => ({
  key: 'sec:companies',
  ttlMs: SEC_COMPANIES_TTL_MS,
  source: 'sec',
  url: `/feeds/sec/companies.json${query(after)}`,
  timeoutMs: 60_000,
  parse: read,
});

/** A company's figures; the value is `null` when it files none. Its rows carry no symbol yet. */
export const companyFeed = (cik: string, after: number | null = null): Feed<SecAnswer<SecCompanyFacts | null>> => ({
  key: `sec:${cik}`,
  ttlMs: SEC_COMPANY_TTL_MS,
  source: 'sec',
  url: `/feeds/sec/company/${cik}.json${query(after)}`,
  timeoutMs: 90_000,
  parse: read,
});
