import type { MacroEvent } from '@quantterminal/sdk';
import { describe, expect, it } from 'vitest';

import { decimalsOf, eventIndicator, plan, readingOf, wakeAt, wanted, withdraw, type Known } from './events.ts';
import { categoryOf, figure, INDICATORS, indicatorById, isOut, periodAt } from './indicators.ts';
import { parseBls, type Published } from './parse.ts';
import { blsBody, DATES, release } from './samples.ts';
import { BEA_SERIES, BLS_SERIES, STATCAN_VECTORS, VALUE_FEEDS } from './sources.ts';

const at = Date.parse;
const NOTHING: Known = { releases: {}, values: {} };
const CPI = at('2026-12-10T13:30:00Z');
const of = (events: readonly MacroEvent[], id: string) => events.find((e) => e.event_id === id);
const indicator = (id: string) => indicatorById(id) ?? expect.unreachable(id);

describe('the table of indicators', () => {
  it('asks only for series the server fetches', () => {
    const lists: Record<string, readonly string[]> = { bls: BLS_SERIES, bea: Object.values(BEA_SERIES).flat(), statcan: STATCAN_VECTORS.map(String) };
    expect(new Set(INDICATORS.map((i) => i.id)).size).toBe(INDICATORS.length);
    for (const i of INDICATORS) {
      expect(i.about.length, i.id).toBeGreaterThan(20);
      if (i.series === undefined) continue;
      expect(VALUE_FEEDS, i.id).toContain(i.series.feed);
      const list = lists[i.series.feed];
      if (list !== undefined) expect(list, i.id).toContain(i.series.id);
    }
    // And every series that is fetched is shown.
    const used = new Set(INDICATORS.map((i) => i.series?.id));
    expect([...Object.values(lists).flat()].filter((id) => !used.has(id))).toEqual([]);
  });

  it('sorts imported events into kinds', () => {
    expect(['Bank Holiday', 'Crude Oil Inventories', 'RBA Gov Speaks', 'ISM Services PMI', 'Building Approvals m/m', 'Unemployment Claims', '10-y Bond Auction', 'Something else'].map(categoryOf)).toEqual(['holiday', 'energy', 'rates', 'business', 'housing', 'jobs', 'bonds', 'other']);
  });
});

describe('figures', () => {
  const series = parseBls(blsBody(35)).CUSR0000SA0 as Published;

  it('works a published series into what traders quote', () => {
    // 1.003 a month, and twelve times that: 3.66%.
    expect(figure(indicator('us-cpi-mom'), series, '2026-11')).toBe(0.3);
    expect(figure(indicator('us-cpi-yoy'), series, '2026-11')).toBe(3.7);
    expect(figure(indicator('us-cpi-mom'), series, '2026-12')).toBeNull();
    const jobs: Published = { points: [{ period: '2026-10', value: 159_500 }, { period: '2026-11', value: 159_494 }], at: null };
    expect(figure(indicator('us-payrolls'), jobs, '2026-11')).toBe(-6);
    const trade: Published = { points: [{ period: '2026-10', value: -20_613.4 }], at: null };
    expect(figure(indicator('eu-trade'), trade, '2026-10')).toBe(-20.6);
  });

  it('knows which period comes out when', () => {
    expect(periodAt(indicator('us-cpi-mom'), CPI, [])).toBe('2026-11');
    // The office's calendar beats the usual lag.
    expect(periodAt(indicator('us-cpi-mom'), CPI, [release('bls', 'Consumer Price Index', '2026-12-10T13:30:00Z', '2026-10')])).toBe('2026-10');
    expect(periodAt(indicator('us-gdp'), at('2026-12-23T13:30:00Z'), [])).toBe('2026-Q3');
    expect(periodAt(indicator('eu-cpi-flash'), at('2027-01-07T10:00:00Z'), [])).toBe('2026-12');
    expect(periodAt(indicator('eu-cpi-flash'), at('2026-10-30T10:00:00Z'), [])).toBe('2026-10');
    expect(periodAt(indicator('us-fed-rate'), at('2026-12-09T19:00:00Z'), [])).toBe('2026-12-09');
  });

  it('tells a new estimate from the one it replaces', () => {
    const gdp = (when: string): Published => ({ points: [{ period: '2026-Q3', value: 4.1 }], at: at(when) });
    expect(isOut(indicator('us-gdp'), gdp('2026-11-25T13:30:00Z'), at('2026-12-23T13:30:00Z'))).toBe(false);
    expect(isOut(indicator('us-gdp'), gdp('2026-12-23T13:30:01Z'), at('2026-12-23T13:30:00Z'))).toBe(true);
    // The ONS says the day only.
    expect(isOut(indicator('uk-cpi'), gdp('2026-12-16T00:00:00Z'), at('2026-12-16T07:00:00Z'))).toBe(true);
  });
});

describe('plan', () => {
  const releases: Known['releases'] = { bls: DATES };
  const BEFORE = CPI - 60_000;
  const AFTER = CPI + 30_000;
  const values = (last: number): Known['values'] => ({ bls: parseBls(blsBody(last)) });

  it('writes every indicator of a release, without a forecast', () => {
    const { write, remove } = plan(BEFORE, [], { ...NOTHING, releases, values: values(34) });
    expect(remove).toEqual([]);
    expect(write.map((e) => e.event_id).sort()).toEqual(['live:us-core-cpi-mom:2026-12-10', 'live:us-core-cpi-yoy:2026-12-10', 'live:us-cpi-mom:2026-12-10', 'live:us-cpi-yoy:2026-12-10', 'live:us-jolts:2026-12-08']);
    expect(of(write, 'live:us-cpi-mom:2026-12-10')).toEqual({ event_id: 'live:us-cpi-mom:2026-12-10', ts: CPI, country: 'US', name: 'CPI m/m', importance: 3, actual: null, forecast: null, previous: 0.3, unit: '%', source: 'bls' });
  });

  it('fills the actual figure when its office has it, and leaves it at that', () => {
    const { write: first } = plan(BEFORE, [], { releases, values: values(34) });
    expect(first.every((e) => e.actual === null)).toBe(true);
    // Out, but the office still answers with the month before.
    expect(plan(AFTER, first, { releases, values: values(34) })).toEqual({ write: [], remove: [] });
    const { write } = plan(AFTER, first, { releases, values: values(35) });
    expect(write.map((e) => [e.event_id, e.actual, e.previous])).toEqual([['live:us-cpi-mom:2026-12-10', 0.3, 0.3]]);
    const stored = first.map((e) => write.find((w) => w.event_id === e.event_id) ?? e);
    // A later revision changes nothing about what came out.
    const revised = { bls: { CUSR0000SA0: { points: [{ period: '2026-10', value: 100 }, { period: '2026-11', value: 102 }], at: null } } };
    expect(plan(AFTER + 86_400_000, stored, { releases, values: revised })).toEqual({ write: [], remove: [] });
  });

  it('follows an office’s calendar when it moves a release', () => {
    const [, thisWeek] = DATES;
    const jobs = release('bls', 'Employment Situation', '2027-01-08T13:30:00Z', '2026-12');
    const { write } = plan(BEFORE, [], { ...NOTHING, releases: { bls: [thisWeek!, release('bls', 'Consumer Price Index', '2027-01-13T13:30:00Z', '2026-12'), jobs] } });
    expect(write.filter((e) => e.event_id.startsWith('live:us-cpi-mom:')).map((e) => [e.event_id, e.source])).toEqual([['live:us-cpi-mom:2026-12-10', 'bls'], ['live:us-cpi-mom:2027-01-13', 'bls']]);
    expect(of(write, 'live:us-payrolls:2027-01-08')).toMatchObject({ name: 'Nonfarm payrolls', importance: 3, forecast: null });

    // Moved by two days: the old date goes.
    const next = plan(BEFORE, write, { ...NOTHING, releases: { bls: [thisWeek!, release('bls', 'Consumer Price Index', '2027-01-15T13:30:00Z', '2026-12'), jobs] } });
    expect(next.remove).toEqual(expect.arrayContaining(['live:us-cpi-mom:2027-01-13', 'live:us-cpi-yoy:2027-01-13']));
    expect(next.remove.every((id) => id.endsWith(':2027-01-13'))).toBe(true);
    expect(next.write.every((e) => e.event_id.endsWith(':2027-01-15'))).toBe(true);
    // An office that did not answer takes nothing away.
    expect(plan(BEFORE, write, NOTHING)).toEqual({ write: [], remove: [] });
  });

  it('knows a past rate decision by the decision itself', () => {
    const decision = { points: [{ period: '2026-12-03', value: 2.75 }], at: Date.parse('2026-12-03T13:15:00Z') };
    const { write } = plan(BEFORE, [], { ...NOTHING, values: { ecb: { 'ecb-deposit': decision, 'ecb-refinancing': decision } }, releases: { ecb: [release('ecb', 'Monetary policy decision', '2027-02-04T13:15:00Z', null)] } });
    expect(of(write, 'live:eu-deposit-rate:2026-12-03')).toMatchObject({ ts: decision.at, actual: 2.75, source: 'ecb' });
    expect(of(write, 'live:eu-deposit-rate:2027-02-04')).toMatchObject({ actual: null, previous: 2.75 });
  });

  it('keeps past weeks when the office’s calendar has moved on, and never touches an imported event', () => {
    const { write } = plan(BEFORE, [], { ...NOTHING, releases });
    const imported: MacroEvent = { event_id: 'fred:10:2026-12-12', ts: CPI + 2 * 86_400_000, country: 'US', name: 'Consumer Price Index', importance: 3, actual: null, forecast: null, previous: null, unit: null, source: 'bls' };
    const later: Known['releases'] = { bls: [release('bls', 'Employment Situation', '2027-01-08T13:30:00Z', '2026-12')] };
    expect(plan(CPI + 86_400_000, [...write, imported], { ...NOTHING, releases: later }).remove).toEqual([]);
  });

  it('gives a figure to the newest estimate of a quarter only', () => {
    const ts = [at('2026-11-25T13:30:00Z'), at('2026-12-10T13:30:00Z')] as const;
    const gdp = ts.map((t) => release('bea', 'Gross Domestic Product', new Date(t).toISOString()));
    const known: Known = { releases: { bea: gdp }, values: { bea: { A191RL: { points: [{ period: '2026-Q2', value: 3 }, { period: '2026-Q3', value: 4.1 }], at: ts[1] } } } };
    const { write } = plan(ts[1] + 60_000, [], known);
    expect(write.map((e) => [e.event_id, e.actual, e.previous])).toEqual([['live:us-gdp:2026-11-25', null, null], ['live:us-gdp:2026-12-10', 4.1, null]]);
  });

  it('shows the figure an estimate will replace before it is out', () => {
    const ts = at('2026-12-23T13:30:00Z');
    const known: Known = { ...NOTHING, releases: { bea: [release('bea', 'Gross Domestic Product', '2026-12-23T13:30:00Z')] }, values: { bea: { A191RL: { points: [{ period: '2026-Q2', value: 3 }, { period: '2026-Q3', value: 4.1 }], at: at('2026-11-25T13:30:00Z') } } } };
    const { write } = plan(ts - 1, [], known);
    expect(write[0]).toMatchObject({ actual: null, previous: 4.1 });
    known.values.bea = { A191RL: { points: [{ period: '2026-Q3', value: 4.3 }], at: ts } };
    expect(plan(ts + 60_000, write, known).write[0]).toMatchObject({ actual: 4.3, previous: 4.1 });
  });

  it('lets an event of three weeks ago be', () => {
    const { write } = plan(BEFORE, [], { releases, values: values(34) });
    expect(plan(CPI + 22 * 86_400_000, write, { ...NOTHING, values: values(35) }).write).toEqual([]);
  });
});

describe('withdraw', () => {
  const kept = (id: string, about: Partial<MacroEvent> = {}): MacroEvent => ({ event_id: `live:${id}:2026-06-10`, ts: at('2026-06-10T12:30:00Z'), country: 'US', name: 'x', importance: 1, actual: null, forecast: 0.2, previous: 0.4, unit: '%', source: 'forexfactory', ...about });

  it('leaves nothing of the export, and keeps what an office published', () => {
    const { write, remove } = withdraw([
      kept('us-cpi-mom', { actual: 0.3 }),
      kept('us-gdp', { event_id: 'live:us-gdp:2026-06-10:2' }),
      kept('us-unemployment-claims'),
      kept('ca-house-prices', { country: 'CA' }),
      kept('jp-bank-holiday', { country: 'JP' }),
    ]);
    expect(write).toEqual([{ event_id: 'live:us-cpi-mom:2026-06-10', ts: at('2026-06-10T12:30:00Z'), country: 'US', name: 'CPI m/m', importance: 3, actual: 0.3, forecast: null, previous: null, unit: '%', source: 'bls' }]);
    expect(remove).toEqual(['live:us-gdp:2026-06-10:2', 'live:us-unemployment-claims:2026-06-10', 'live:ca-house-prices:2026-06-10', 'live:jp-bank-holiday:2026-06-10']);
  });

  it('touches neither an office’s events nor an imported file', () => {
    expect(withdraw([kept('us-cpi-yoy', { source: 'bls' }), kept('x', { event_id: 'mine-1' })])).toEqual({ write: [], remove: [] });
  });
});

describe('when to ask', () => {
  const event = (id: string, ts: number, actual: number | null = null): MacroEvent => ({ event_id: id, ts, country: 'US', name: 'x', importance: 3, actual, forecast: null, previous: null, unit: '%', source: 'bls' });
  const cpi = event('live:us-cpi-mom:2026-12-10', CPI);

  it('asks an office at growing steps after its release until the figure is there', () => {
    expect(wanted(CPI - 1, [cpi]).size).toBe(0);
    expect(wakeAt(CPI - 5_000, [cpi])).toBe(CPI + 2_000);
    expect(wanted(CPI + 2_000, [cpi])).toEqual(new Map([['bls', CPI + 2_000]]));
    expect(wanted(CPI + 50_000, [cpi])).toEqual(new Map([['bls', CPI + 25_000]]));
    expect(wakeAt(CPI + 50_000, [cpi])).toBe(CPI + 60_000);
    expect(wakeAt(CPI + 3 * 86_400_000 + 1, [cpi])).toBe(CPI + 4 * 86_400_000);
    expect(wanted(CPI + 60_000, [event(cpi.event_id, CPI, 0.3)]).size).toBe(0);
    expect(wanted(CPI + 22 * 86_400_000, [cpi]).size).toBe(0);
  });

  it('asks nobody about an event without a source of figures', () => {
    const other = [event('fred:10:2026-12-10', CPI), event('live:us-fomc-minutes:2026-12-10', CPI)];
    expect(wanted(CPI + 60_000, other).size).toBe(0);
    expect(wakeAt(CPI - 60_000, other)).toBeNull();
  });
});

describe('small things', () => {
  it('shows as many decimals as the figures have', () => {
    const e: MacroEvent = { event_id: 'x-2026-12-10', ts: CPI, country: 'US', name: 'x', importance: 1, actual: null, forecast: 51.25, previous: 50, unit: null, source: 'file' };
    expect(decimalsOf(e)).toBe(2);
    expect(decimalsOf({ ...e, forecast: 3, previous: 2, unit: '%' })).toBe(1);
    expect(decimalsOf({ ...e, event_id: 'live:us-payrolls:2026-12-10', forecast: 51.25 })).toBe(0);
    expect(eventIndicator({ event_id: 'fred:10:2026-12-10' })).toBeNull();
  });

  it('gives an event the figures up to its own', () => {
    const known: Known = { releases: { bls: DATES }, values: { bls: parseBls(blsBody(35)) } };
    const [e] = plan(CPI, [], known).write.filter((x) => x.event_id === 'live:us-cpi-mom:2026-12-10');
    const { period, points } = readingOf(known, { ...e!, ts: CPI - 30 * 86_400_000 });
    expect(period).toBe('2026-10');
    expect(points).toHaveLength(33);
    expect(points[32]).toEqual({ period: '2026-10', value: 0.3 });
  });
});
