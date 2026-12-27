/**
 * Company figures from the SEC's EDGAR, asked by this app's own server: the SEC needs no key but
 * answers no page of another site. The page sends a company's number (CIK) and never an address.
 * A company's document holds everything it ever reported, up to some 30 MB, so it is read here and
 * the page gets the few figures it shows.
 *
 * The SEC's list of companies is another matter: it is on www.sec.gov, which refuses programs that
 * name no one to write to. The app brings a copy (`sec-companies.json`), and asks for today's list
 * only when its owner set a name of their own.
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Connect } from 'vite';

import { parseSecCompanies, parseSecCompanyFacts, SEC_PREDECESSORS, type SecCompany } from '../../packages/sdk-ts/src/market/sec.ts';
import { Http, sendJson, type Fetch } from './feedHttp.ts';
import { SourceError } from './src/calendar/parse.ts';
import type { FeedAnswer } from './src/calendar/sources.ts';
import { SEC_COMPANIES_TTL_MS, SEC_COMPANY_TTL_MS } from './src/market/secFeeds.ts';

const NAME = 'SEC EDGAR';
/**
 * The SEC asks automated clients to say what they are. Whoever wants to be reachable puts a name
 * and an address there (`QT_SEC_USER_AGENT`); this default names no one.
 */
export const DEFAULT_AGENT = 'Local charting workstation (personal use)';
/** The SEC allows ten requests a second. */
const SPACING_MS = 150;
/** Newer figures than the kept ones are asked for at most this often per company. */
const AGAIN_MS = 60_000;
/** An address that asked too much is let in again after about ten minutes. */
const REFUSED_MS = 10 * 60_000;
const MAX_BYTES = 64 * 1024 * 1024;
/** Companies kept in memory, some 200 KB each. */
const MAX_KEPT = 40;

/** `companies`, or a company's ten digits. */
type SecFeedId = string;

export const COMPANIES_URL = 'https://www.sec.gov/files/company_tickers_exchange.json';
/** The copy of that list, renewed by `scripts/sec-companies.ts`. */
export const COMPANIES_FILE = fileURLToPath(new URL('./sec-companies.json', import.meta.url));
const factsUrl = (cik: string): string => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;

const siteOf = (id: SecFeedId): string => new URL(id === 'companies' ? COMPANIES_URL : factsUrl(id)).host;

export class SecFeeds {
  private readonly kept = new Map<SecFeedId, FeedAnswer & { at: number }>();
  private readonly failed = new Map<SecFeedId, { at: number; error: string }>();
  private readonly running = new Map<SecFeedId, Promise<FeedAnswer>>();
  private readonly http: Http;
  /** The last request in line. */
  private line: Promise<unknown> = Promise.resolve();
  private lastAsked = Number.NEGATIVE_INFINITY;
  /** By site: www.sec.gov can refuse what data.sec.gov answers. */
  private readonly refusedUntil = new Map<string, number>();
  private copy: Promise<FeedAnswer> | null = null;

  constructor(
    fetch: Fetch,
    private readonly agent: string = DEFAULT_AGENT,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    private readonly readCopy: () => Promise<string> = () => readFile(COMPANIES_FILE, 'utf8'),
  ) {
    this.http = new Http(fetch, NAME, undefined, MAX_BYTES);
  }

  /**
   * The list of companies, or a company's figures: `value` is `null` with a time when the SEC has none for it. With
   * `after`, an answer from then on.
   */
  async get(id: SecFeedId, after: number | null = null): Promise<FeedAnswer> {
    if (id !== 'companies') return this.answer(id, after);
    if (this.agent === DEFAULT_AGENT) return this.brought();
    const today = await this.answer(id, after);
    return today.value === null ? { ...(await this.brought()), error: today.error } : today;
  }

  /** The list the app brings along, as old as its file says. */
  private brought(): Promise<FeedAnswer> {
    this.copy ??= this.readCopy()
      .then((text): FeedAnswer => {
        const list = JSON.parse(text) as { as_of: string };
        const value: SecCompany[] = parseSecCompanies(list);
        return { at: Date.parse(list.as_of), value, error: null };
      })
      .catch((): FeedAnswer => {
        this.copy = null;
        return { at: null, value: null, error: `${NAME} list of companies could not be read` };
      });
    return this.copy;
  }

  private answer(id: SecFeedId, after: number | null): Promise<FeedAnswer> {
    const running = this.running.get(id);
    if (running !== undefined) return running;
    const [now, kept, failed] = [this.now(), this.kept.get(id), this.failed.get(id)];
    const ttl = id === 'companies' ? SEC_COMPANIES_TTL_MS : SEC_COMPANY_TTL_MS;
    if (kept !== undefined && (now - kept.at < AGAIN_MS || (after === null ? now - kept.at < ttl : kept.at >= after))) return Promise.resolve(kept);
    if (this.refuses(id) || (failed !== undefined && now - failed.at < SPACING_MS)) return Promise.resolve(this.without(id, failed?.error ?? this.refusal()));
    const run = this.ask(id).finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  private without(id: SecFeedId, error: string): FeedAnswer {
    return { ...(this.kept.get(id) ?? { at: null, value: null }), error };
  }

  private refuses(id: SecFeedId): boolean {
    return this.now() < (this.refusedUntil.get(siteOf(id)) ?? 0);
  }

  private refusal(): string {
    return `${NAME} takes no more requests from this address for some minutes`;
  }

  private async ask(id: SecFeedId): Promise<FeedAnswer> {
    const turn = this.line.then(async () => {
      if (this.refuses(id)) throw new SourceError(this.refusal());
      return this.load(id);
    });
    this.line = turn.catch(() => undefined);
    try {
      const answer = { at: this.now(), value: await turn, error: null };
      this.kept.delete(id);
      this.kept.set(id, answer);
      const oldest = [...this.kept.keys()].find((k) => k !== 'companies');
      if (this.kept.size > MAX_KEPT + 1 && oldest !== undefined) this.kept.delete(oldest);
      this.failed.delete(id);
      return answer;
    } catch (error) {
      const message = error instanceof SourceError ? error.message : `${NAME} sent something other than expected`;
      this.failed.set(id, { at: this.now(), error: message });
      return this.without(id, message);
    }
  }

  private async load(id: SecFeedId): Promise<unknown> {
    if (id === 'companies') return parseSecCompanies(await this.read(id, COMPANIES_URL));
    const facts = await this.read(id, factsUrl(id));
    if (facts === null) return null;
    // A company that moved under a new number has its earlier reports under the old one.
    const before = SEC_PREDECESSORS[id];
    return parseSecCompanyFacts(facts, '', before === undefined ? null : await this.read(id, factsUrl(before)));
  }

  private async read(id: SecFeedId, url: string): Promise<unknown> {
    const pause = this.lastAsked + SPACING_MS - this.now();
    if (pause > 0) await this.sleep(pause);
    this.lastAsked = this.now();
    try {
      return JSON.parse(await this.http.text(url, { headers: { 'User-Agent': this.agent, Accept: 'application/json' } })) as unknown;
    } catch (error) {
      if (!(error instanceof SourceError)) throw error;
      // Funds, trusts and most foreign companies' second listings file no figures.
      if (error.status === 404 && id !== 'companies') return null;
      if (error.status === 403 || error.status === 429) {
        this.refusedUntil.set(siteOf(id), this.now() + REFUSED_MS);
        throw new SourceError(this.refusal(), error.status);
      }
      throw error;
    }
  }
}

/** Answers `/sec/companies.json` and `/sec/company/<ten digits>.json`, with `?after=<epoch ms>` for an answer from then on. */
export function serveSec(feeds: SecFeeds): Connect.NextHandleFunction {
  return (req, res, next) => {
    const [, list, cik, after] = /^\/sec\/(?:(companies)|company\/(\d{10}))\.json(?:\?after=(\d{1,15}))?$/.exec(req.url ?? '') ?? [];
    const id = list ?? cik;
    if (id === undefined || req.method !== 'GET') {
      next();
      return;
    }
    void feeds.get(id, after === undefined ? null : Number(after)).then((answer) => sendJson(res, answer));
  };
}
