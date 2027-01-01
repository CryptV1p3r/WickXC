import type { MarketQuote } from '@quantterminal/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { companies } from './companies.ts';
import { COINGECKO_KEEP_MS, coinsFeed, earlierFundFeed, fundFeed, MarketFeeds, marketFeeds, QUOTES_TTL_MS, stocksFeed, type Feed, type FeedCache } from './feeds.ts';
import { coinSnapshot } from './keep.ts';
import { makeKey, seal, unseal } from './sealed.ts';

const feed = (key: string, source: Feed<string>['source'] = 'coingecko', ttlMs = 60_000): Feed<string> => ({ key, ttlMs, source, url: `https://source/${key}`, parse: (body) => body.toUpperCase() });

/** Feeds on a clock that only `sleep` and `advance` move, with answers given per request. */
function setup(answer: (url: string, count: number) => Response | Error = () => new Response('ok')) {
  const kept = new Map<string, { at: number; value: unknown }>();
  const cache: FeedCache = { get: async (key) => kept.get(key) ?? null, set: async (key, stored) => void kept.set(key, stored), delete: async (key) => void kept.delete(key) };
  const sealed = new Map<string, { at: number; value: unknown }>();
  const sealedCache = {
    get: async (key: string) => sealed.get(key) ?? null,
    set: async (key: string, stored: { at: number; value: unknown }) => void sealed.set(key, stored),
    delete: async (key: string) => void sealed.delete(key),
    sweep: async (keep: (at: number) => boolean) => sealed.forEach((s, key) => keep(s.at) || sealed.delete(key)),
  };
  const asked: { url: string; at: number }[] = [];
  let clock = 1_000_000;
  const feeds = new MarketFeeds({
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    cache,
    sealed: sealedCache,
    fetch: async (url) => {
      asked.push({ url: url.replace('https://source/', ''), at: clock });
      const given = answer(url, asked.length);
      if (given instanceof Error) throw given;
      return given;
    },
  });
  return { feeds, kept, sealed, asked, advance: (ms: number) => (clock += ms) };
}

describe('MarketFeeds', () => {
  it('fetches once, keeps the answer on the device and asks again when it has grown old', async () => {
    const { feeds, kept, sealed, asked, advance } = setup();
    const f = feed('coins');
    await Promise.all([feeds.ensure(f), feeds.ensure(f)]);
    expect(feeds.read(f)).toEqual({ value: 'OK', at: 1_000_000, loading: false, error: null });
    expect(sealed.get('coins')).toEqual({ at: 1_000_000, value: 'OK' });
    expect(kept.size).toBe(0);
    await feeds.ensure(f);
    expect(asked).toHaveLength(1);
    advance(60_000);
    await feeds.ensure(f);
    await feeds.ensure(f, true);
    expect(asked).toHaveLength(3);
  });

  it('opens with the answer of the last visit and fetches only an old one', async () => {
    const { feeds, sealed, asked } = setup();
    sealed.set('young', { at: 999_000, value: 'KEPT' });
    sealed.set('old', { at: 0, value: 'KEPT' });
    await feeds.ensure(feed('young'));
    expect(feeds.read(feed('young'))).toMatchObject({ value: 'KEPT', at: 999_000, loading: false });
    const seen: (string | null)[] = [];
    feeds.subscribe(() => seen.push(feeds.read(feed('old')).value));
    await feeds.ensure(feed('old'));
    expect(seen).toEqual([null, 'KEPT', 'OK']);
    expect(asked.map((a) => a.url)).toEqual(['old']);
  });

  it('recalls an answer without asking the source', async () => {
    const { feeds, sealed, asked } = setup();
    sealed.set('coins', { at: 0, value: 'KEPT' });
    await feeds.recall(feed('coins'));
    await feeds.recall(feed('nothing'));
    expect(feeds.read(feed('coins')).value).toBe('KEPT');
    expect(asked).toEqual([]);
  });

  it('asks CoinGecko one request after another and other sources at once', async () => {
    const { feeds, asked } = setup();
    await Promise.all([feeds.ensure(feed('a')), feeds.ensure(feed('b')), feeds.ensure(feed('fund', 'ishares')), feeds.ensure(feed('c'))]);
    const at = Object.fromEntries(asked.map((a) => [a.url, a.at - 1_000_000]));
    expect(at).toMatchObject({ a: 0, b: 1_500, c: 3_000 });
    expect(asked.findIndex((a) => a.url === 'fund')).toBeLessThan(asked.findIndex((a) => a.url === 'b'));
  });

  it('waits when CoinGecko refuses, and says so meanwhile', async () => {
    const { feeds, asked } = setup((_, count) => (count < 3 ? new Response('slow down', { status: 429 }) : new Response('ok')));
    const waits: (number | null)[] = [];
    feeds.subscribe(() => waits.push(feeds.waitingUntil));
    await feeds.ensure(feed('coins'));
    expect(asked.map((a) => a.at - 1_000_000)).toEqual([0, 60_000, 180_000]);
    expect(waits).toContain(1_060_000);
    expect(feeds.waitingUntil).toBeNull();
    expect(feeds.read(feed('coins')).value).toBe('OK');
  });

  it('gives up after two waits and then leaves CoinGecko alone for five minutes', async () => {
    const { feeds, asked, advance } = setup(() => new Response('', { status: 429 }));
    await Promise.all([feeds.ensure(feed('coins')), feeds.ensure(feed('etfs'))]);
    expect(asked.map((a) => a.url)).toEqual(['coins', 'coins', 'coins']);
    expect(feeds.read(feed('coins'))).toMatchObject({ value: null, loading: false, error: 'CoinGecko: too many requests, try again in a few minutes' });
    expect(feeds.read(feed('etfs')).error).toBe('CoinGecko: too many requests, try again in 5 min');
    advance(5 * 60_000);
    void feeds.ensure(feed('etfs'), true);
    await vi.waitFor(() => expect(asked.at(-1)?.url).toBe('etfs'));
  });

  it('deletes what CoinGecko said a day ago, and nothing of other sources', async () => {
    const { feeds, kept, sealed, advance } = setup();
    const [coins, fund] = [feed('coins'), feed('fund', 'ishares')];
    await Promise.all([feeds.ensure(coins), feeds.ensure(fund)]);
    advance(COINGECKO_KEEP_MS - 1_500);
    await feeds.ensure(feed('later'));
    advance(1_500);
    await feeds.expire();
    expect(feeds.read(coins)).toEqual({ value: null, at: null, loading: false, error: 'CoinGecko: the last figures were a day old and have been deleted' });
    expect([...sealed.keys()]).toEqual(['later']);
    expect(feeds.read(fund).value).toBe('OK');
    expect(kept.has('fund')).toBe(true);
    // It can be fetched again.
    await feeds.ensure(coins);
    expect(feeds.read(coins)).toMatchObject({ value: 'OK', error: null });
  });

  it('shows no answer that is older than a day when the app opens', async () => {
    const { feeds, sealed, advance } = setup();
    sealed.set('coins', { at: 1_000_000, value: 'KEPT' });
    advance(COINGECKO_KEEP_MS);
    await feeds.recall(feed('coins'));
    expect(feeds.read(feed('coins')).value).toBeNull();
  });

  it('keeps the last answer when a refresh fails', async () => {
    const answers = [new Response('ok'), new Error('offline'), new Response('', { status: 502 })];
    const { feeds } = setup((_, count) => answers[count - 1]!);
    const f = feed('sp500', 'ishares');
    await feeds.ensure(f);
    await feeds.ensure(f, true);
    expect(feeds.read(f)).toMatchObject({ value: 'OK', at: 1_000_000, error: 'iShares: could not be reached' });
    await feeds.ensure(f, true);
    expect(feeds.read(f)).toMatchObject({ value: 'OK', error: 'iShares: answered with an error (502)' });
  });

  it('reads a page of coins and refuses a holdings file without shares', () => {
    expect(coinsFeed(1).ttlMs).toBe(QUOTES_TTL_MS);
    expect(() => fundFeed('sp500').parse('<html>please accept</html>')).toThrow();
    expect(earlierFundFeed('sp500').parse(' \n')).toBeNull();
  });
});

describe('sealed answers', () => {
  it('come back only with their key, under their name and time', async () => {
    const key = await makeKey();
    const sealed = await seal(key, 'coins:1', { at: 7, value: [{ symbol: 'BTC' }] });
    expect(new TextDecoder('latin1').decode(sealed.data)).not.toContain('BTC');
    expect(await unseal(key, 'coins:1', sealed)).toEqual({ at: 7, value: [{ symbol: 'BTC' }] });
    await expect(unseal(key, 'coins:2', sealed)).rejects.toThrow();
    await expect(unseal(key, 'coins:1', { ...sealed, at: 8 })).rejects.toThrow();
    await expect(unseal(await makeKey(), 'coins:1', sealed)).rejects.toThrow();
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });
});

describe('coinSnapshot', () => {
  const coin = (symbol: string, marketCap: number | null, name = symbol) => ({ id: name, symbol, name, price: 2, change: { '24h': 0.01 }, marketCap, volume: 5 }) as unknown as MarketQuote;

  it('gives one row per ticker, the larger coin of two', () => {
    expect(coinSnapshot([coin('BTC', 900), coin('ABC', 5, 'Small'), coin('ABC', 9, 'Large'), coin('NONE', null)], 7).map((r) => [r.symbol, r.name, r.weight, r.change_pct, r.as_of, r.source])).toEqual([
      ['BTC', 'BTC', 900, 0.01, 7, 'coingecko'],
      ['ABC', 'Large', 9, 0.01, 7, 'coingecko'],
    ]);
  });
});

describe('companies', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes names from the holdings files and logos from the quotes', async () => {
    const holdings = ['Fund Holdings as of,"Dec 21, 2026"', '', 'Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Notional Value,Quantity,Price,Location,Exchange,Currency,FX Rate,Market Currency,Accrual Date', '"BRKB","BERKSHIRE HATHAWAY INC CLASS B","Financials","Equity","1,000.00","1.60","1,000.00","2.00","500.00","United States","NYSE","USD","1.00","USD","-"', ''].join('\n');
    const quote = (symbol: string, name: string) => ({ id: `${name}-xstock`, symbol, name, image: `https://assets.coingecko.com/${symbol}.png`, tokenized_market_data: { current_price: 500, market_cap: 1, total_volume: 1 } });
    vi.stubGlobal('fetch', async (url: string) => new Response(url.startsWith('/feeds/') ? holdings : JSON.stringify([quote('brk.b', 'Berkshire'), quote('nvda', 'NVIDIA')])));
    await Promise.all([marketFeeds.ensure(fundFeed('sp500')), marketFeeds.ensure(stocksFeed(1))]);
    expect(marketFeeds.read(fundFeed('sp500')).error).toBeNull();
    const known = companies();
    expect(known.get('BRKB')).toMatchObject({ name: 'Berkshire Hathaway Inc Class B', image: { framed: true } });
    expect(known.get('NVDA')?.name).toBe('NVIDIA');
    expect(companies()).toBe(known);
  });
});
