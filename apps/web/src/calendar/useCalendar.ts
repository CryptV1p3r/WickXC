/** The economic calendar of the page: its events and filters, and the sync that keeps them live from the first time it is opened or shown on the charts. */

import type { MacroEvent, MarketStore } from '@quantterminal/sdk';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ChartMarker } from '../chart/ChartPane.tsx';
import { marketFeeds } from '../heatmap/feeds.ts';
import { desktopShell } from '../pwa.ts';
import { eventMarkers } from './markers.ts';
import { CalendarSync, withdrawExport, type SyncState } from './sync.ts';
import { eventCategory, filterEvents, loadSettings, saveSettings, type CalendarSettings } from './view.ts';

const NO_EVENTS: readonly MacroEvent[] = [];
const NO_MARKERS: readonly ChartMarker[] = [];

export interface EconomicCalendar {
  /** Every stored event in order of time; `null` until the lake has answered. */
  events: readonly MacroEvent[] | null;
  /** Those the filters let through. */
  shown: readonly MacroEvent[];
  settings: CalendarSettings;
  change: (patch: Partial<CalendarSettings>) => void;
  /** What the sources last said; `null` where the page has no server to ask them. */
  sync: SyncState | null;
  /** Asks the sources again. */
  refresh: () => void;
  /** Starts the live data. */
  open: () => void;
  /** Marks for the charts, empty while they are switched off. */
  markers: readonly ChartMarker[];
  error: string | null;
}

export function useCalendar(store: MarketStore | null, version: number, onWritten: () => void): EconomicCalendar {
  const [settings, setSettings] = useState(loadSettings);
  const [events, setEvents] = useState<readonly MacroEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [opened, setOpened] = useState(false);
  /** The store once it holds nothing of Forex Factory any more: only then is it read. */
  const [clean, setClean] = useState<MarketStore | null>(null);
  const running = useRef<CalendarSync | null>(null);
  const written = useRef(onWritten);
  written.current = onWritten;
  const live = (opened || settings.onCharts) && !desktopShell();
  const wanted = opened || settings.onCharts;

  useEffect(() => {
    if (store === null) return;
    let current = true;
    withdrawExport(store, marketFeeds).then(
      () => current && setClean(store),
      (reason: unknown) => current && setError(reason instanceof Error ? reason.message : String(reason)),
    );
    return () => {
      current = false;
    };
  }, [store]);

  useEffect(() => {
    if (clean === null || !wanted) return;
    let current = true;
    clean.macroEvents().then(
      (list) => {
        if (!current) return;
        setEvents(list);
        setError(null);
      },
      (reason: unknown) => current && setError(reason instanceof Error ? reason.message : String(reason)),
    );
    return () => {
      current = false;
    };
  }, [clean, version, wanted]);

  useEffect(() => {
    if (clean === null || !live) return;
    const calendar = new CalendarSync({
      store: clean,
      feeds: marketFeeds,
      now: Date.now,
      later: (turn, ms) => {
        const timer = window.setTimeout(turn, ms);
        return () => window.clearTimeout(timer);
      },
      onWritten: () => written.current(),
      onState: setSync,
    });
    running.current = calendar;
    void calendar.start();
    // Timers of a page in the background run late, and those of a sleeping computer not at all.
    const wake = () => {
      if (document.visibilityState === 'visible') void calendar.turn();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      calendar.stop();
      running.current = null;
    };
  }, [clean, live]);

  const change = useCallback((patch: Partial<CalendarSettings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);
  const refresh = useCallback(() => void running.current?.turn(true), []);
  const open = useCallback(() => setOpened(true), []);
  const shown = useMemo(() => (events === null ? NO_EVENTS : filterEvents(events, settings)), [events, settings]);
  const markers = useMemo(() => (settings.onCharts ? eventMarkers(shown.filter((e) => eventCategory(e) !== 'holiday')) : NO_MARKERS), [settings.onCharts, shown]);
  return useMemo(() => ({ events, shown, settings, change, sync, refresh, open, markers, error }), [events, shown, settings, change, sync, refresh, open, markers, error]);
}
