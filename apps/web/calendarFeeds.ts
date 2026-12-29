/**
 * The economic calendar's sources, asked by this app's own server because they answer no page of
 * another site. Each id stands for fixed addresses, so this is no way to reach anything else. An
 * answer is read here, kept, and handed on as JSON; a source is never asked more often than
 * `mannersOf` allows, however many pages are open.
 */

import type { Connect } from 'vite';

import { Http, sendJson, type Fetch } from './feedHttp.ts';
import { BANK_RELEASES, FOMC } from './src/calendar/bankSchedule.ts';
import { BLS_RELEASES } from './src/calendar/blsSchedule.ts';
import {
  parseBea,
  parseBeaDates,
  parseBls,
  parseCensus,
  parseCensusDates,
  parseEcbDates,
  parseEcbDecision,
  parseEurostat,
  parseEurostatDates,
  parseFedDates,
  parseFedStatement,
  parseOns,
  parseOnsDates,
  parseStatcan,
  parseStatcanDates,
  SourceError,
  type Published,
  type Release,
} from './src/calendar/parse.ts';
import {
  BEA_SERIES,
  BLS_SERIES,
  CALENDAR_FEEDS,
  EUROSTAT_SERIES,
  mannersOf,
  OFFICES,
  officeOf,
  ONS_SERIES,
  STATCAN_VECTORS,
  type CalendarFeedId,
  type EurostatId,
  type FeedAnswer,
  type Office,
  type OnsId,
  type ValueFeed,
} from './src/calendar/sources.ts';

const DAY = 86_400_000;
/** Release dates handed to the page: those that can still get a figure, and the weeks ahead. */
const DATES_FROM = -28 * DAY;
const DATES_TO = 100 * DAY;

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// -- national accounts -----------------------------------------------------------------------------

const PROBE_BYTES = 4 * 1024;
/** Enough for a series of 26 months or more, whose lines are some 25 bytes long. */
const TAIL_BYTES = 2 * 1024;

/**
 * The last lines of some series in a national accounts file. Such a file is 37 MB, one line per
 * series and period in the order of the codes, so each code is found by halving the file with
 * small range requests instead of loading it.
 */
async function lastLines(http: Http, url: string, codes: readonly string[]): Promise<{ body: string; at: number | null }> {
  const head = await http.open(url, { method: 'HEAD' });
  const [size, modified] = [Number(head.headers.get('content-length')), head.headers.get('last-modified') ?? ''];
  if (!(size > 0)) throw new SourceError('BEA sent no file');
  const changed = Date.parse(modified);
  const at = Number.isFinite(changed) ? changed : null;
  const known = http.files.get(url);
  if (known !== undefined && at !== null && known.modified === modified) return { body: known.body, at };
  const part = async (from: number, to: number): Promise<string> => {
    const response = await http.open(url, { headers: { Range: `bytes=${from}-${Math.min(to, size) - 1}` } });
    if (response.status !== 206) {
      await response.body?.cancel();
      throw new SourceError('BEA sent the whole file instead of a part');
    }
    if ((response.headers.get('last-modified') ?? '') !== modified) throw new SourceError('BEA changed the file while it was read');
    return http.body(response);
  };
  /** Where a line of a known code starts: probes of one code narrow the search for the next. */
  const marks: { at: number; code: string }[] = [];
  let body = '';
  for (const code of [...codes].sort()) {
    // The first line whose code is greater lies in (low, high].
    let low = Math.max(0, ...marks.filter((m) => m.code <= code).map((m) => m.at));
    let high = Math.min(size, ...marks.filter((m) => m.code > code).map((m) => m.at));
    while (high - low > PROBE_BYTES) {
      const middle = Math.floor((low + high) / 2);
      const text = await part(middle, middle + PROBE_BYTES);
      const start = middle === 0 ? 0 : text.indexOf('\n') + 1;
      const found = /^([A-Z0-9]+),/.exec(text.slice(start))?.[1];
      if (found === undefined) {
        // The header, or no whole line: everything before it is smaller than any code.
        low = middle + PROBE_BYTES;
        continue;
      }
      marks.push({ at: middle + start, code: found });
      if (found > code) high = middle;
      else low = middle + start;
    }
    const text = await part(Math.max(0, low - TAIL_BYTES), high + PROBE_BYTES);
    body += `${text.split(/\r?\n/).slice(1, -1).filter((line) => line.startsWith(`${code},`)).join('\n')}\n`;
  }
  http.files.set(url, { modified, body });
  return { body, at };
}

async function bea(http: Http): Promise<Record<string, Published>> {
  const out: Record<string, Published> = {};
  for (const [file, codes] of Object.entries(BEA_SERIES)) {
    const { body, at } = await lastLines(http, `https://apps.bea.gov/national/Release/TXT/NipaData${file}.txt`, codes);
    Object.assign(out, http.read(() => parseBea(body, at)));
  }
  return out;
}

// -- rate decisions --------------------------------------------------------------------------------

async function fed(http: Http): Promise<Record<string, Published>> {
  const news = await http.text('https://www.federalreserve.gov/feeds/press_monetary.xml');
  // The newest first; the address holds the day.
  const statement = news
    .split('<item>')
    .slice(1)
    .filter((item) => item.includes('issues FOMC statement'))
    .map((item) => /https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/monetary(\d{4})(\d{2})(\d{2})a\.htm/.exec(item))
    .find((m) => m !== null);
  if (statement == null) throw new SourceError('The Federal Reserve lists no statement');
  const page = await http.text(statement[0]);
  return http.read(() => parseFedStatement(page, `${statement[1]}-${statement[2]}-${statement[3]}`));
}

async function ecb(http: Http, now: number): Promise<Record<string, Published>> {
  const year = new Date(now).getUTCFullYear();
  // Until its first decision a year has no list.
  for (const y of [year, year - 1]) {
    const index = await http.text(`https://www.ecb.europa.eu/press/govcdec/mopo/${y}/html/index_include.en.html`).catch((error: unknown) => {
      if (y === year) return '';
      throw error;
    });
    const link = /"(\/press\/pr\/date\/(\d{4})\/html\/ecb\.mp\d\d(\d{2})(\d{2})~[0-9a-f]+\.en\.html)"/.exec(index);
    if (link === null) continue;
    const page = await http.text(`https://www.ecb.europa.eu${link[1]}`);
    return http.read(() => parseEcbDecision(page, `${link[2]}-${link[3]}-${link[4]}`));
  }
  throw new SourceError('The European Central Bank lists no decision');
}

// -- feeds -----------------------------------------------------------------------------------------

const VALUES: Record<string, (http: Http, now: number) => Promise<Record<string, Published>>> = {
  bls: async (http, now) => {
    const year = new Date(now).getUTCFullYear();
    const body = await http.post('https://api.bls.gov/publicAPI/v1/timeseries/data/', { seriesid: BLS_SERIES, startyear: String(year - 2), endyear: String(year) });
    return http.read(() => parseBls(body));
  },
  bea: (http) => bea(http),
  census: async (http) => {
    const body = await http.text('https://www.census.gov/economic-indicators/indicator.xml');
    return http.read(() => parseCensus(body));
  },
  statcan: async (http) => {
    const body = await http.post(
      'https://www150.statcan.gc.ca/t1/wds/rest/getDataFromVectorsAndLatestNPeriods',
      STATCAN_VECTORS.map((vectorId) => ({ vectorId, latestN: 26 })),
    );
    return http.read(() => parseStatcan(body));
  },
  fed: (http) => fed(http),
  ecb: (http, now) => ecb(http, now),
};

async function values(id: ValueFeed, http: Http, now: number): Promise<Record<string, Published>> {
  const [office = '', name = ''] = id.split(/-(.*)/s);
  if (office === 'eurostat') {
    const body = await http.text(`https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${EUROSTAT_SERIES[name as EurostatId]}&lastTimePeriod=26`);
    return { [name]: http.read(() => parseEurostat(body)) };
  }
  if (office === 'ons') {
    const body = await http.text(`https://www.ons.gov.uk/${ONS_SERIES[name as OnsId]}/data`);
    return { [name]: http.read(() => parseOns(body)) };
  }
  const load = VALUES[id];
  if (load === undefined) throw new SourceError(`no feed ${id}`);
  return load(http, now);
}

/** A schedule that comes with the app. Past its last day it says so instead of showing nothing. */
const typed = (office: Office, releases: readonly Release[]) => async (_http: Http, now: number): Promise<Release[]> => {
  const until = Math.max(0, ...releases.map((r) => r.ts));
  if (now > until) throw new SourceError(`${OFFICES[office].name}: this version does not know the dates after ${day(until)}`);
  return [...releases];
};
const bank = (office: Office) => typed(office, BANK_RELEASES[office] ?? []);

const DATES: Record<Office, (http: Http, now: number) => Promise<Release[]>> = {
  // The BLS's website asks programs to stay away.
  bls: typed('bls', BLS_RELEASES),
  boe: bank('boe'),
  boc: bank('boc'),
  boj: bank('boj'),
  rba: bank('rba'),
  snb: bank('snb'),
  bea: async (http) => {
    const body = await http.text('https://apps.bea.gov/API/signup/release_dates.json');
    return http.read(() => parseBeaDates(body));
  },
  census: async (http) => {
    const body = await http.text('https://www.census.gov/economic-indicators/calendar-listview.html');
    return http.read(() => parseCensusDates(body));
  },
  fed: async (http) => {
    const body = await http.text('https://www.federalreserve.gov/json/calendar.json');
    const listed = http.read(() => parseFedDates(body));
    // It lists a year's meetings only shortly before they begin.
    const last = Math.max(0, ...listed.filter((r) => r.title === FOMC).map((r) => r.ts));
    return [...listed, ...(BANK_RELEASES.fed ?? []).filter((r) => r.ts > last + DAY)];
  },
  ecb: async (http) => {
    const body = await http.text('https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html');
    return http.read(() => parseEcbDates(body));
  },
  eurostat: async (http, now) => {
    const body = await http.text(
      `https://ec.europa.eu/eurostat/o/calendars/eventsJson?start=${day(now + DATES_FROM)}T00:00:00Z&end=${day(now + DATES_TO)}T00:00:00Z&timeZone=UTC&theme=0&category=0&keywords=`,
    );
    return http.read(() => parseEurostatDates(body));
  },
  ons: async (http, now) => {
    const page = (type: string, from: number, to: number) =>
      http.text(`https://api.beta.ons.gov.uk/v1/search/releases?limit=500&release-type=${type}&sort=release_date_asc&fromDate=${day(from)}&toDate=${day(to)}`);
    const [past, coming] = await Promise.all([page('type-published', now + DATES_FROM, now), page('type-upcoming', now, now + DATES_TO)]);
    return http.read(() => [...parseOnsDates(past), ...parseOnsDates(coming)]);
  },
  statcan: async (http) => {
    const body = await http.text('https://www150.statcan.gc.ca/n1/dai-quo/ssi/homepage/schedule-key_indicators-eng.json');
    return http.read(() => parseStatcanDates(body));
  },
};

async function load(id: CalendarFeedId, fetch: Fetch, now: number, files: Map<string, { modified: string; body: string }>): Promise<unknown> {
  const office = officeOf(id);
  const http = new Http(fetch, OFFICES[office].name, files);
  if (!id.startsWith('dates-')) return values(id as ValueFeed, http, now);
  return (await DATES[office](http, now)).filter((r) => r.ts >= now + DATES_FROM && r.ts <= now + DATES_TO);
}

/** Asks the sources, one feed of an office at a time, and keeps what they answered. */
export class CalendarFeeds {
  private readonly kept = new Map<CalendarFeedId, FeedAnswer & { at: number }>();
  private readonly asked = new Map<CalendarFeedId, number[]>();
  private readonly running = new Map<CalendarFeedId, Promise<FeedAnswer>>();
  private readonly failed = new Map<CalendarFeedId, string>();
  private readonly lanes = new Map<string, Promise<unknown>>();
  private readonly files = new Map<string, { modified: string; body: string }>();

  constructor(
    private readonly fetch: Fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** The feed's answer: one from `after` on if a time is given and the source may be asked, otherwise the kept one while it is young. */
  get(id: CalendarFeedId, after: number | null = null): Promise<FeedAnswer> {
    const running = this.running.get(id);
    if (running !== undefined) return running;
    const now = this.now();
    const manners = mannersOf(id);
    const kept = this.kept.get(id);
    if (kept !== undefined && (after === null ? now - kept.at < manners.keepMs : kept.at >= Math.min(after, now))) return Promise.resolve(kept);
    const asked = (this.asked.get(id) ?? []).filter((at) => now - at < DAY);
    if (asked.length >= manners.perDay || now - (asked[asked.length - 1] ?? Number.NEGATIVE_INFINITY) < manners.spacingMs) {
      const error = this.failed.get(id) ?? null;
      return Promise.resolve(kept === undefined ? { at: null, value: null, error: error ?? 'This source was asked a moment ago' } : { ...kept, error });
    }
    this.asked.set(id, [...asked, now]);
    const run = this.ask(id).finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  private async ask(id: CalendarFeedId): Promise<FeedAnswer> {
    const lane = officeOf(id);
    const turn = (this.lanes.get(lane) ?? Promise.resolve()).then(() => load(id, this.fetch, this.now(), this.files));
    this.lanes.set(
      lane,
      turn.catch(() => undefined),
    );
    try {
      const answer = { at: this.now(), value: await turn, error: null };
      this.kept.set(id, answer);
      this.failed.delete(id);
      return answer;
    } catch (error) {
      const message = error instanceof SourceError ? error.message : `${id} could not be read`;
      this.failed.set(id, message);
      return { ...(this.kept.get(id) ?? { at: null, value: null }), error: message };
    }
  }
}

/** Answers `/calendar/<feed>.json`, with `?after=<epoch ms>` for an answer from then on. */
export function serveCalendar(feeds: CalendarFeeds): Connect.NextHandleFunction {
  const known = new Set<string>(CALENDAR_FEEDS);
  return (req, res, next) => {
    const [, id = '', after] = /^\/calendar\/([a-z0-9-]+)\.json(?:\?after=(\d{1,15}))?$/.exec(req.url ?? '') ?? [];
    if (!known.has(id) || req.method !== 'GET') {
      next();
      return;
    }
    void feeds.get(id as CalendarFeedId, after === undefined ? null : Number(after)).then((answer) => sendJson(res, answer));
  };
}
