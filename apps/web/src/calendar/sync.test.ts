import type { MacroEvent } from '@quantterminal/sdk';
import { describe, expect, it, vi } from 'vitest';

import { MarketFeeds, type FeedCache } from '../heatmap/feeds.ts';
import { parseBls } from './parse.ts';
import { blsBody, DATES } from './samples.ts';
import { CalendarSync, NO_SERVER, withdrawExport, type SyncState } from './sync.ts';

const CPI = Date.parse('2026-12-10T13:30:00Z');
const MINUTE = 60_000;

/** A page with its own clock, lake and server; the BLS has November from `published` on. */
function page(start: number, { published = CPI + 40_000, down = false, body = null as string | null, slow = null as Promise<void> | null, cache = new Map<string, { at: number; value: unknown }>() } = {}) {
  const world = { now: start, down, asked: [] as string[], stored: new Map<string, MacroEvent>(), states: [] as SyncState[], written: 0, timer: null as { at: number; turn: () => void } | null };
  const answer = (url: string) => {
    const [, id = '', after] = /calendar\/([a-z0-9-]+)\.json(?:\?after=(\d+))?/.exec(url) ?? [];
    world.asked.push(`${id}${after === undefined ? '' : ` after ${Number(after) - CPI}`}`);
    if (world.down) return { at: null, value: null, error: `${id} could not be reached` };
    const value = id === 'dates-bls' ? DATES : id === 'bls' ? parseBls(blsBody(world.now >= published ? 35 : 34)) : id.startsWith('dates-') ? [] : {};
    return { at: world.now, value, error: null };
  };
  const store: FeedCache = { get: async (key) => cache.get(key) ?? null, set: async (key, value) => void cache.set(key, value), delete: async (key) => void cache.delete(key) };
  const feeds = new MarketFeeds({ fetch: async (url) => {
      if (url.includes('/bea.json')) await slow;
      return new Response(body ?? JSON.stringify(answer(url)));
    }, now: () => world.now, sleep: async () => undefined, cache: store, sealed: { ...store, sweep: async () => undefined } });
  const lake = {
    macroEvents: async ({ from = 0 }: { from?: number } = {}) => [...world.stored.values()].filter((e) => e.ts >= from),
    upsert: async (_table: string, rows: readonly object[]) => {
      for (const row of rows as readonly MacroEvent[]) world.stored.set(row.event_id, row);
      return rows.length;
    },
    removeMacroEvents: async (ids: readonly string[]) => ids.forEach((id) => world.stored.delete(id)),
  };
  const sync = new CalendarSync({
    store: lake,
    feeds,
    now: () => world.now,
    later: (turn, ms) => {
      const timer = { at: world.now + ms, turn };
      world.timer = timer;
      return () => {
        if (world.timer === timer) world.timer = null;
      };
    },
    onWritten: () => (world.written += 1),
    onState: (state) => world.states.push(state),
  });
  /** Lets the page's timers run until `end`. */
  const until = async (end: number) => {
    while (world.timer !== null && world.timer.at <= end) {
      world.now = world.timer.at;
      world.timer = null;
      await sync.turn();
    }
    world.now = end;
  };
  const cpi = () => world.stored.get('live:us-cpi-mom:2026-12-10');
  return { world, sync, until, cpi, cache, lake, feeds };
}

describe('the live calendar', () => {
  it('fills itself and has the figure seconds after it is published', async () => {
    const { world, sync, until, cpi } = page(CPI - 5 * MINUTE);
    await sync.start();
    // The dates first: they say which figures are awaited.
    expect(world.asked.slice(0, 13).every((a) => a.startsWith('dates-'))).toBe(true);
    expect(world.asked).toHaveLength(39);
    expect(cpi()).toMatchObject({ forecast: null, previous: 0.3, actual: null });
    expect(world.states.at(-1)).toMatchObject({ running: false, lake: null });

    world.asked.length = 0;
    await until(CPI + 59_000);
    // Published 40 s after the hour: two questions come too early, and nobody else is asked.
    expect(world.asked).toEqual(['bls after 2000', 'bls after 25000']);
    expect(cpi()?.actual).toBeNull();
    await until(CPI + 61_000);
    expect(world.asked).toEqual(['bls after 2000', 'bls after 25000', 'bls after 60000']);
    expect(cpi()).toMatchObject({ actual: 0.3, previous: 0.3 });
  });

  it('shows a figure that is there while a slower source is still on its way', async () => {
    let arrive: () => void = () => undefined;
    const { world, sync, cpi } = page(CPI + 5 * MINUTE, { slow: new Promise((resolve) => (arrive = resolve)) });
    const turn = sync.start();
    await vi.waitFor(() => expect(cpi()?.actual).toBe(0.3));
    expect(world.states.at(-1)?.running).toBe(true);
    arrive();
    await turn;
    expect(world.states.at(-1)?.running).toBe(false);
  });

  it('asks for the dates once a day, and when the user wants them', async () => {
    const start = CPI - 86_400_000;
    const { world, sync, until } = page(start, { published: 0 });
    await sync.start();
    world.asked.length = 0;
    await until(start + 23 * 60 * MINUTE);
    expect(world.asked.filter((a) => a.startsWith('dates-'))).toEqual([]);
    await sync.turn(true);
    expect(world.asked.filter((a) => a.startsWith('dates-bls'))).toHaveLength(1);
    await until(start + 48 * 60 * MINUTE);
    expect(world.asked.filter((a) => a.startsWith('dates-bls'))).toHaveLength(2);
  });

  it('takes the withdrawn export off the device and leaves the rest', async () => {
    const { world, lake, feeds, cache } = page(CPI);
    const event = (event_id: string, source: string): MacroEvent => ({ event_id, ts: CPI, country: 'US', name: 'x', importance: 1, actual: 0.3, forecast: 0.2, previous: 0.4, unit: '%', source });
    for (const e of [event('live:us-cpi-mom:2026-12-10', 'forexfactory'), event('live:us-unemployment-claims:2026-12-10', 'forexfactory'), event('mine-1', 'manual')]) world.stored.set(e.event_id, e);
    cache.set('calendar:week', { at: CPI, value: { at: CPI, value: [], error: null } });
    cache.set('calendar:bls', { at: CPI, value: { at: CPI, value: {}, error: null } });
    await withdrawExport(lake, feeds);
    expect([...cache.keys()]).toEqual(['calendar:bls']);
    expect([...world.stored.values()].map((e) => [e.event_id, e.source, e.actual, e.forecast, e.previous])).toEqual([
      ['live:us-cpi-mom:2026-12-10', 'bls', 0.3, null, null],
      ['mine-1', 'manual', 0.3, 0.2, 0.4],
    ]);
  });

  it('opens with what was kept, without asking for what is still young', async () => {
    const first = page(CPI - 90 * MINUTE);
    await first.sync.start();
    const second = page(CPI - 80 * MINUTE, { cache: first.cache });
    await second.sync.start();
    expect(second.world.asked).toEqual([]);
    expect(second.cpi()).toMatchObject({ previous: 0.3 });
  });

  it('waits longer after each failure and recovers', async () => {
    const start = CPI - 3 * 60 * MINUTE;
    const { world, sync, until, cpi } = page(start, { down: true });
    await sync.start();
    expect(world.states.at(-1)?.sources.find((s) => s.id === 'dates-bls')).toEqual({ id: 'dates-bls', at: null, error: 'Economic calendar: dates-bls could not be reached' });
    const times = () => world.asked.filter((a) => a === 'dates-bls').length;
    await until(start + 4 * MINUTE);
    // After 15, 30, 60 and 120 s.
    expect(times()).toBe(5);
    world.down = false;
    await sync.turn(true);
    expect(cpi()).toBeDefined();
    expect(world.states.at(-1)?.sources.find((s) => s.id === 'dates-bls')).toEqual({ id: 'dates-bls', at: world.now, error: null });
  });

  it('says when no server of the app answers', async () => {
    const { world, sync } = page(CPI - MINUTE, { body: '<!doctype html><title>WickXC</title>' });
    await sync.start();
    expect(world.states.at(-1)?.sources[0]?.error).toBe(`Economic calendar: ${NO_SERVER}`);
    expect(world.stored.size).toBe(0);
  });

  it('stops with the page', async () => {
    const { world, sync } = page(CPI - MINUTE);
    await sync.start();
    sync.stop();
    world.asked.length = 0;
    expect(world.timer).toBeNull();
    await sync.turn(true);
    expect(world.asked).toEqual([]);
  });
});
