/** The company of the Fundamentals tab: which one it is, its figures from the lake, and the sources that keep them up to date while the tab is open. */

import type { FundamentalRow, MarketStore } from '@quantterminal/sdk';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { fundFeed, marketFeeds } from '../heatmap/feeds.ts';
import { desktopShell } from '../pwa.ts';
import { chosenCompany, CompanyList, fundPrice, type Company, type SharePrice } from './company.ts';
import { planFundamentals } from './planFundamentals.ts';
import { companiesFeed, companyFeed } from './secFeeds.ts';

const LAST_KEY = 'qt.fundamentals.company';
/** How often the page looks whether its answers have grown old. */
const LOOK_MS = 5 * 60_000;
const PRICES = fundFeed('usmarket');

const readLast = (): string | null => {
  try {
    return window.localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};

export interface SourceNote {
  name: string;
  at: number | null;
  error: string | null;
}

/** Where a company's figures stand. */
export interface Fundamentals {
  /** `null` until the list of companies, or an import, names one. */
  company: Company | null;
  list: CompanyList;
  /** Its figures in the lake; `null` until they were read. */
  rows: readonly FundamentalRow[] | null;
  /** What the SEC says of it, apart from the figures. */
  report: { form: string; filed: string; period_end: string; url: string } | null;
  /** The SEC has no figures of it. */
  none: boolean;
  /** Its closing price in an index fund's file. */
  close: SharePrice | null;
  /** The page has a server that asks the SEC. */
  live: boolean;
  loading: boolean;
  sources: SourceNote[];
  error: string | null;
  pick: (symbol: string) => void;
  refresh: () => void;
}

const NO_COMPANIES: never[] = [];

/** `share` is the ticker behind the active chart, `null` when it shows no share. */
export function useFundamentals(store: MarketStore | null, version: number, onWritten: () => void, instrument: string | null, share: string | null): Fundamentals {
  const live = !desktopShell();
  const [imported, setImported] = useState<readonly string[] | null>(null);
  const [picked, setPicked] = useState<{ symbol: string; instrument: string | null } | null>(null);
  const [last, setLast] = useState(readLast);
  const [stored, setStored] = useState<{ symbol: string; rows: readonly FundamentalRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const written = useRef(onWritten);
  written.current = onWritten;

  useSyncExternalStore(marketFeeds.subscribe, marketFeeds.getVersion);
  const directory = marketFeeds.read(companiesFeed());
  const prices = marketFeeds.read(PRICES);

  useEffect(() => {
    if (store === null) return undefined;
    let current = true;
    store.fundamentalSymbols().then(
      (symbols) => current && setImported((before) => (before?.join() === symbols.join() ? before : symbols)),
      (reason: unknown) => current && setError(reason instanceof Error ? reason.message : String(reason)),
    );
    return () => {
      current = false;
    };
  }, [store, version]);

  // An imported company need not be known as a share.
  const bare = instrument?.slice(0, instrument.lastIndexOf('@')) ?? null;
  const charted = share ?? (bare !== null && imported?.includes(bare) === true ? bare : null);
  const listed = directory.value?.value ?? NO_COMPANIES;
  const list = useMemo(() => new CompanyList(listed, imported ?? NO_COMPANIES), [listed, imported]);
  // The chart's own company may still be missing from a list that is on its way.
  const waiting = live ? directory.value === null && (directory.loading || directory.error === null) : imported === null;
  const company = useMemo(() => (waiting && list.get(charted) === null ? null : chosenCompany(list, { charted, picked, instrument, last })), [waiting, list, charted, picked, instrument, last]);
  const { symbol, cik } = company ?? { symbol: null, cik: null };
  const reports = cik === null ? null : marketFeeds.read(companyFeed(cik));

  const ask = useCallback(
    (force: boolean) => {
      if (!live) return;
      const after = force ? Date.now() : null;
      void marketFeeds.ensure(companiesFeed(after), force && marketFeeds.read(companiesFeed()).error !== null);
      void marketFeeds.ensure(PRICES, force);
      if (cik !== null) void marketFeeds.ensure(companyFeed(cik, after), force);
    },
    [live, cik],
  );
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') ask(false);
    };
    look();
    const timer = window.setInterval(look, LOOK_MS);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('online', look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('online', look);
    };
  }, [ask]);

  // What the SEC answered goes into the lake, and the page reads it from there: the screener sees the same figures, and so does a visit without a connection.
  const facts = reports?.value?.value ?? null;
  const answered = useMemo(() => (facts === null || symbol === null ? null : facts.rows.map((row) => ({ ...row, symbol }))), [facts, symbol]);
  useEffect(() => {
    if (store === null || symbol === null) return undefined;
    let current = true;
    const run = async () => {
      let rows = await store.fundamentals(symbol);
      if (answered !== null) {
        const { write, remove } = planFundamentals(rows, answered);
        if (write.length > 0 || remove.length > 0) {
          await store.removeFundamentals(symbol, remove);
          await store.upsert('fundamentals', write);
          rows = await store.fundamentals(symbol);
          written.current();
        }
      }
      if (current) {
        setStored({ symbol, rows });
        setError(null);
      }
    };
    run().catch((reason: unknown) => current && setError(reason instanceof Error ? reason.message : String(reason)));
    return () => {
      current = false;
    };
  }, [store, symbol, answered, version]);

  const close = useMemo(() => (symbol === null ? null : fundPrice(prices.value, symbol)), [prices.value, symbol]);
  const pick = useCallback(
    (wanted: string) => {
      setPicked({ symbol: wanted, instrument });
      setLast(wanted);
      try {
        window.localStorage.setItem(LAST_KEY, wanted);
      } catch {
        // Only this visit remembers it.
      }
    },
    [instrument],
  );
  const refresh = useCallback(() => ask(true), [ask]);

  // The SEC's answer can be there before the lake is open.
  const own = stored !== null && stored.symbol === symbol ? stored.rows : answered;
  return {
    company,
    list,
    rows: own,
    report: facts?.report ?? null,
    none: reports !== null && reports.value !== null && reports.value.value === null,
    close,
    live,
    loading: waiting || (symbol !== null && own === null) || reports?.loading === true || (live && cik !== null && reports?.value === null && reports.error === null),
    sources: live
      ? [
          { name: 'Company reports, SEC EDGAR', at: reports?.value?.at ?? null, error: reports?.error ?? reports?.value?.error ?? (cik === null ? directory.error : null) },
          { name: 'List of companies, SEC', at: directory.value?.at ?? null, error: directory.error ?? directory.value?.error ?? null },
          { name: 'Closing prices, iShares', at: prices.at, error: prices.error },
        ]
      : [],
    error,
    pick,
    refresh,
  };
}
