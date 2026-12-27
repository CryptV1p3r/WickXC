import type { FundamentalRow, MarketStore } from '@quantterminal/sdk';
import { ChevronDown, CloudOff, ExternalLink, FileSpreadsheet, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import { Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { clockText } from '../chart/dateStyle.ts';
import { partsAt } from '../chart/timeFormat.ts';
import { useCompany } from '../heatmap/companies.ts';
import { properName, tickerOf } from '../heatmap/model.ts';
import { TileMark } from '../heatmap/TileMark.tsx';
import { QuoteContext, toneOf, useQuote, type QuoteSource } from '../shell/quotes.ts';
import { cn } from '../ui/cn.ts';
import { EMPTY_ACTION, EmptyState } from '../ui/EmptyState.tsx';
import { formatCompact, formatNumber, formatPercent } from '../ui/format.ts';
import { Popover, PopoverContent, PopoverTrigger, Tip } from '../ui/primitives.tsx';
import { Segments } from '../ui/Segments.tsx';
import { barEnd } from '../workspace/barSpan.ts';
import { newestPrice, shareOf, type Company, type CompanyList, type SharePrice } from './company.ts';
import { behindSince, currencyOf, GROUP_LABELS, statement, valuation, type Group, type Period, type StatementRow, type Valuation } from './fundamentals.ts';
import { MarketImport } from './MarketImport.tsx';
import { useFundamentals, type Fundamentals } from './useFundamentals.ts';

interface FundamentalsPanelProps {
  store: MarketStore | null;
  /** `symbol@venue` of the active chart: its company is shown first. */
  instrument: string | null;
  /** Every instrument with bars, for the price of a company that is not on the chart. */
  instruments: readonly string[];
  timeZone: string;
  hours12: boolean;
  version: number;
  onWritten: () => void;
}

const FUNDAMENTALS_CLI = 'uv run quantterminal market LAKE fundamentals AAPL MSFT --export fundamentals.parquet';
const PERIODS = [
  { id: 'FY', label: 'Annual' },
  { id: 'Q', label: 'Quarterly' },
] as const;
/** Columns: as many years as a decade, as many quarters as three years. */
const COLUMNS: Record<Period, number> = { FY: 10, Q: 12 };
const GROUPS = Object.keys(GROUP_LABELS) as Group[];

const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const day = (at: string | number): string => dayFormat.format(typeof at === 'string' ? Date.parse(at) : at);

function cell(row: StatementRow, v: number | null): string {
  if (row.kind === 'ratio') return formatPercent(v, 1, row.metric.endsWith('_growth'));
  if (row.unit.endsWith('/shares')) return formatNumber(v, 2);
  return formatCompact(v);
}

/** The chart's price of its share, and when it was that. */
function chartPrice(source: QuoteSource, instrument: string, price: number | null): SharePrice | null {
  if (price === null) return null;
  const market = source.marketOf(instrument);
  const summary = source.summaryOf(instrument);
  const stored = summary === null ? null : barEnd(summary.lastMs, summary.timeframe);
  const listed = market === null ? null : source.listedAt(market.venue);
  const at = source.liveKeyOf(instrument) !== null ? Date.now() : Math.max(listed ?? 0, stored ?? 0);
  return { value: price, at, from: 'chart' };
}

/**
 * Company fundamentals: statements by fiscal year or quarter, growth, margins and the valuation at
 * the newest price. The figures come by themselves from the reports companies file with the SEC; a
 * file can still be imported beside them.
 */
export function FundamentalsPanel({ store, instrument, instruments, timeZone, hours12, version, onWritten }: FundamentalsPanelProps) {
  const quotes = useContext(QuoteContext);
  const share = shareOf(instrument, instrument === null ? null : (quotes.summaryOf(instrument)?.assetClass ?? null));
  const tab = useFundamentals(store, version, onWritten, instrument, share);
  const { company, rows, close } = tab;
  const [period, setPeriod] = useState<Period>('FY');
  const table = useMemo(() => statement(rows ?? [], period, COLUMNS[period]), [rows, period]);

  const ticker = company === null ? null : tickerOf(company.symbol);
  const bare = (i: string) => i.slice(0, i.lastIndexOf('@'));
  const isOwn = (i: string) => ticker !== null && tickerOf(shareOf(i, quotes.summaryOf(i)?.assetClass ?? null) ?? bare(i)) === ticker;
  const onChart = instrument !== null && isOwn(instrument) ? instrument : null;
  const quote = useQuote(onChart);
  const saved = useMemo(
    () =>
      ticker === null
        ? []
        : instruments.flatMap((i): SharePrice[] => {
            const summary = quotes.summaryOf(i);
            return summary?.assetClass === 'EQUITY' && tickerOf(bare(i)) === ticker ? [{ value: summary.lastClose, at: barEnd(summary.lastMs, summary.timeframe), from: 'bars' }] : [];
          }),
    [instruments, quotes, ticker],
  );
  const price = newestPrice([onChart === null ? null : chartPrice(quotes, onChart, quote.price), ...saved, close]);
  const value = useMemo(() => valuation(rows ?? [], price?.value ?? null), [rows, price?.value]);

  const clock = (ms: number) => clockText(partsAt(ms, timeZone), hours12);
  const filled = rows !== null && rows.length > 0;
  // A company that reports once a year still has a balance sheet at that quarter's end.
  const complete = period === 'FY' ? table.periods.length > 0 : table.rows.some((r) => r.group === 'income' || r.group === 'cash');
  const body = () => {
    if (filled && complete) return <Table table={table} period={period} currency={currencyOf(rows)} calculated={table.rows.some((r) => r.calculated.includes(true))} />;
    if (filled) {
      return (
        <EmptyState
          icon={FileSpreadsheet}
          title={`No ${period === 'FY' ? 'annual' : 'quarterly'} figures for ${company?.symbol ?? ''}`}
          testId="fundamentals-empty"
          action={
            <button type="button" className={EMPTY_ACTION} onClick={() => setPeriod(period === 'FY' ? 'Q' : 'FY')}>
              Show {period === 'FY' ? 'quarterly' : 'annual'} figures
            </button>
          }
        >
          {period === 'Q' ? 'Foreign companies report to the SEC once a year.' : 'This company has not filed an annual report yet.'}
        </EmptyState>
      );
    }
    return <Nothing tab={tab} store={store} />;
  };

  return (
    <div data-testid="fundamentals-panel" data-symbol={company?.symbol ?? ''} className="@container flex h-full flex-col text-[13px]">
      <header className="flex shrink-0 flex-col gap-3 border-b border-panel-edge px-3 pt-2.5 pb-3">
        <div className="flex items-center gap-2">
          <CompanyPick company={company} list={tab.list} onPick={tab.pick} />
          <span className="flex-1" />
          {tab.live && <Status tab={tab} clock={clock} />}
        </div>
        {filled && <KeyFigures value={value} price={price} currency={currencyOf(rows)} />}
        {filled && company?.cik != null && <Behind rows={rows} cik={company.cik} />}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Segments label="Period" testId="fundamentals-period" options={PERIODS} value={period} onChange={setPeriod} />
          {tab.report !== null && filled && (
            <a
              data-testid="fundamentals-report"
              href={tab.report.url}
              target="_blank"
              rel="noreferrer"
              title={`Form ${tab.report.form} on the SEC’s website`}
              className="inline-flex items-center gap-1 text-ink-muted underline-offset-2 hover:text-ink hover:underline"
            >
              {/^10-Q/.test(tab.report.form) ? 'Quarterly' : 'Annual'} report of {day(tab.report.filed)}
              <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </header>
      {tab.error !== null && <p className="shrink-0 px-3 pt-2 text-down">{tab.error}</p>}
      <div data-testid="fundamentals-scroll" className="tnum relative min-h-0 flex-1 overflow-auto">
        {body()}
        <footer className="sticky left-0 flex w-[100cqw] flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-4 pb-5 text-ink-faint">
          <p className="min-w-[240px] flex-1 leading-relaxed">
            {tab.live
              ? 'Figures come from the reports companies file with the SEC. A price that is not on the chart is the close in an iShares fund’s daily file.'
              : 'Open QuantTerminal in the browser and the figures come by themselves.'}
          </p>
          <MarketImport store={store} label="Import a file" testId="fundamentals-import" onImported={onWritten} />
        </footer>
      </div>
    </div>
  );
}

// -- the statements --------------------------------------------------------------------------------------

const NAME_CELL = 'sticky left-0 z-[1] bg-panel pr-3 pl-3 text-left font-normal';

function Table({ table, period, currency, calculated }: { table: ReturnType<typeof statement>; period: Period; currency: string; calculated: boolean }) {
  return (
    <>
      <table data-testid="fundamentals-table" className="w-full border-separate border-spacing-0">
        <thead>
          <tr className="text-ink-muted">
            <th scope="col" className={cn(NAME_CELL, 'top-0 z-[3] h-11 min-w-[150px] border-b border-panel-edge text-ink-faint @[600px]:min-w-[200px]')}>
              {currency}
            </th>
            {table.periods.map((p) => (
              <th key={p.end} scope="col" data-testid="fundamentals-column" title={`Ended ${day(p.end)}`} className="sticky top-0 z-[2] h-11 border-b border-panel-edge bg-panel px-3 text-right font-medium whitespace-nowrap text-ink">
                {period === 'FY' ? `FY${p.fiscalYear}` : month.format(Date.parse(p.end))}
                {period === 'FY' && <span className="block text-[12px] leading-tight font-normal text-ink-faint">{month.format(Date.parse(p.end))}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {GROUPS.map((group) => {
            const rows = table.rows.filter((r) => r.group === group);
            return (
              rows.length > 0 && (
                <Fragment key={group}>
                  <tr>
                    <th scope="colgroup" colSpan={table.periods.length + 1} className="pt-4 pb-1 text-left font-semibold text-ink">
                      <span className="sticky left-0 px-3">{GROUP_LABELS[group]}</span>
                    </th>
                  </tr>
                  {rows.map((row) => (
                    <tr key={row.metric} data-testid="fundamentals-row" data-metric={row.metric} className="group">
                      <th scope="row" className={cn(NAME_CELL, 'h-7 text-ink-muted group-hover:bg-panel-raised')}>
                        {row.label}
                      </th>
                      {row.values.map((v, i) => (
                        <td
                          key={table.periods[i]?.end ?? i}
                          data-value={v ?? ''}
                          {...(row.calculated[i] === true ? { 'data-calculated': '', title: 'Worked out from the company’s reports' } : {})}
                          className={cn('px-3 text-right whitespace-nowrap group-hover:bg-panel-raised', v === null ? 'text-ink-faint' : row.metric.endsWith('_growth') ? toneOf(v) : 'text-ink')}
                        >
                          {cell(row, v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Fragment>
              )
            );
          })}
        </tbody>
      </table>
      {period === 'Q' && calculated && (
        <p data-testid="fundamentals-note" className="sticky left-0 w-[100cqw] px-3 pt-4 leading-relaxed text-ink-faint">
          Companies give no fourth quarter of its own, and cash flows only for the year so far. The app works those quarters out from the reports before and after them.
        </p>
      )}
    </>
  );
}

const UNMATCHED: Record<NonNullable<Valuation['unmatched']>, (currency: string) => string> = {
  currency: (currency) => `This company reports in ${currency} and its price is in USD, so market cap, P/E and P/S are left out.`,
  foreign: () => 'One share traded in the US can stand for several of a foreign company’s, so market cap, P/E and P/S are left out.',
};

const missing = (byClass: Valuation['byClass']): string =>
  byClass.length === 2 ? 'market cap, P/E, P/S and EPS are missing' : byClass[0] === 'eps' ? 'P/E and EPS are missing' : 'market cap and P/S are missing';

/** Says so when the SEC's data ends before the company's newest reports. */
function Behind({ rows, cik }: { rows: readonly FundamentalRow[]; cik: string }) {
  const end = behindSince(rows, Date.now());
  if (end === null) return null;
  return (
    <p data-testid="fundamentals-behind" className="leading-relaxed text-ink-muted">
      The SEC’s data for this company ends in {month.format(Date.parse(end))}. Its newer reports are{' '}
      <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-`} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-2">
        on the SEC’s website
      </a>
      .
    </p>
  );
}

function KeyFigures({ value, price, currency }: { value: Valuation; price: SharePrice | null; currency: string }) {
  return (
    <div data-testid="fundamentals-valuation" className="tnum flex flex-col gap-2">
      <dl className="grid grid-cols-[repeat(3,auto)] justify-start gap-x-7 gap-y-2.5 @[560px]:grid-cols-[repeat(5,auto)]">
        <KeyFigure label="Price" note={price === null ? undefined : price.from === 'chart' ? 'On the chart' : `Close, ${dayFormat.format(price.at).replace(/, \d{4}$/, '')}`} testId="price">
          {formatNumber(price?.value ?? null, 2)}
        </KeyFigure>
        <KeyFigure label="Market cap" note={value.marketCap === null || value.sharesAt === null ? undefined : `Shares of ${month.format(Date.parse(value.sharesAt))}`} testId="market-cap">
          {formatCompact(value.marketCap)}
        </KeyFigure>
        <KeyFigure label="P/E" testId="pe" note={value.eps !== null && value.eps <= 0 && value.unmatched === null ? 'Loss' : undefined}>
          {formatNumber(value.priceToEarnings, 1)}
        </KeyFigure>
        <KeyFigure label="P/S" testId="ps">
          {formatNumber(value.priceToSales, 1)}
        </KeyFigure>
        <KeyFigure label={currency === 'USD' ? 'EPS' : `EPS, ${currency}`} note={value.epsEnd === null ? undefined : `${value.epsBasis === 'TTM' ? '12 months' : 'Year'} to ${month.format(Date.parse(value.epsEnd))}`} testId="eps">
          {formatNumber(value.eps, 2)}
        </KeyFigure>
      </dl>
      {value.unmatched !== null && <p className="leading-relaxed text-ink-muted">{UNMATCHED[value.unmatched](currency)}</p>}
      {value.unmatched === null && value.byClass.length > 0 && (
        <p data-testid="fundamentals-by-class" className="leading-relaxed text-ink-muted">
          This company gives its {value.byClass.map((what) => (what === 'eps' ? 'earnings per share' : 'number of shares')).join(' and ')} for each class of shares. The SEC’s data leaves classes out, so {missing(value.byClass)} here.
        </p>
      )}
    </div>
  );
}

function KeyFigure({ label, note, testId, children }: { label: string; note?: string | undefined; testId: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-[12.5px] text-ink-faint">{label}</dt>
      <dd data-testid={`fundamentals-${testId}`} className="text-[16px] leading-snug font-medium text-ink">
        {children}
      </dd>
      {note !== undefined && <dd className="text-[12px] text-ink-faint">{note}</dd>}
    </div>
  );
}

// -- the company -----------------------------------------------------------------------------------------

function Mark({ symbol, size }: { symbol: string; size: number }) {
  return <TileMark tile={{ image: useCompany(symbol)?.image ?? null, instrument: null, label: symbol }} size={size} />;
}

const FOUND = 60;

/** The company on screen as a button that opens a search over all of them. */
function CompanyPick({ company, list, onPick }: { company: Company | null; list: CompanyList; onPick: (symbol: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const options = useRef<HTMLDivElement>(null);
  const found = useMemo(() => (open ? list.search(text, FOUND) : []), [open, list, text]);
  useEffect(() => {
    options.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const pick = (c: Company | undefined) => {
    if (c === undefined) return;
    onPick(c.symbol);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setText('');
        setAt(0);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" data-testid="fundamentals-company" className="-ml-1 flex min-w-0 items-center gap-2.5 rounded-lg p-1 pr-2 text-left hover:bg-panel-hover data-[state=open]:bg-panel-hover">
          {company === null ? (
            <span className="flex h-8 items-center gap-2 px-1 text-[15px] font-semibold text-ink">
              <Search className="size-4 text-ink-muted" />
              Find a company
            </span>
          ) : (
            <>
              <Mark symbol={company.symbol} size={32} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[15px] leading-tight font-semibold text-ink">{properName(company.name)}</span>
                <span className="truncate text-[12.5px] text-ink-muted">{[company.symbol, company.cik === null ? 'from a file' : company.exchange].filter((x) => x !== null).join(' · ')}</span>
              </span>
            </>
          )}
          <ChevronDown className="size-4 shrink-0 text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="flex w-[min(380px,calc(100vw-16px))] flex-col p-0">
        <div className="flex items-center gap-2.5 border-b border-panel-edge px-3">
          <Search className="size-4 text-ink-muted" />
          <input
            data-testid="fundamentals-search"
            role="combobox"
            aria-expanded="true"
            aria-controls="fundamentals-found"
            aria-label="Find a company"
            placeholder="Name or ticker"
            // The popover opens to type a name.
            autoFocus
            className="h-10 min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none! placeholder:text-ink-faint phone:h-12 phone:text-[16px]"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setAt((n) => Math.min(found.length - 1, n + 1));
              else if (e.key === 'ArrowUp') setAt((n) => Math.max(0, n - 1));
              else if (e.key === 'Enter') pick(found[at]);
              else return;
              e.preventDefault();
            }}
          />
        </div>
        <div ref={options} id="fundamentals-found" role="listbox" aria-label="Companies" className="max-h-[min(360px,50vh)] overflow-y-auto p-1">
          {found.length === 0 && <p className="px-2.5 py-3 text-ink-muted">{text.trim() === '' ? 'The list of companies is not here yet.' : 'No company matches. Newly listed ones come with the next update of the app.'}</p>}
          {found.map((c, i) => (
            <button
              key={c.symbol}
              type="button"
              role="option"
              aria-selected={i === at}
              tabIndex={-1}
              data-testid="fundamentals-option"
              data-symbol={c.symbol}
              className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13.5px] aria-selected:bg-panel-hover phone:h-13"
              onPointerMove={() => setAt(i)}
              onClick={() => pick(c)}
            >
              <Mark symbol={c.symbol} size={24} />
              <span className="w-16 shrink-0 truncate font-medium text-ink">{c.symbol}</span>
              <span className="min-w-0 flex-1 truncate text-ink-muted">{properName(c.name)}</span>
              {c.exchange !== null && <span className="shrink-0 text-[12px] text-ink-faint">{c.exchange}</span>}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// -- where the figures stand -----------------------------------------------------------------------------

const withoutName = (error: string): string => error.replace(/^(?:SEC EDGAR|iShares): (?:SEC EDGAR )?/, '');

function Status({ tab, clock }: { tab: Fundamentals; clock: (ms: number) => string }) {
  const at = tab.sources[0]?.at ?? null;
  const failed = tab.sources.filter((s) => s.error !== null).length;
  return (
    <span className="flex shrink-0 items-center">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" data-testid="fundamentals-status" data-running={tab.loading} data-failed={failed} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] whitespace-nowrap text-ink-muted hover:bg-panel-hover hover:text-ink">
            {failed > 0 && !tab.loading && <CloudOff className="size-3.5 text-warn" />}
            {tab.loading ? 'Updating' : at === null ? 'Offline' : `Updated ${clock(at)}`}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="flex w-[320px] flex-col gap-2 p-3 text-[13px]">
          <p className="font-medium">Sources</p>
          <ul className="flex flex-col gap-1.5">
            {tab.sources.map((s) => (
              <li key={s.name} className="flex flex-col">
                <span className="flex justify-between gap-3">
                  <span>{s.name}</span>
                  <span className="tnum text-ink-muted">{s.at === null ? '—' : Date.now() - s.at > 86_400_000 ? day(s.at) : clock(s.at)}</span>
                </span>
                {s.error !== null && <span className="text-[12.5px] text-warn">{withoutName(s.error)}</span>}
              </li>
            ))}
          </ul>
          <p className="border-t border-panel-edge pt-2 leading-relaxed text-ink-muted">While this tab is open it looks for a new report every six hours.</p>
        </PopoverContent>
      </Popover>
      <Tip label="Look for a new report">
        <button type="button" data-testid="fundamentals-refresh" aria-label="Refresh" disabled={tab.loading} className="grid size-7 shrink-0 place-items-center rounded-md text-ink-muted hover:bg-panel-hover hover:text-ink disabled:opacity-60 phone:size-10" onClick={tab.refresh}>
          <RefreshCw className={cn('size-3.5', tab.loading && 'animate-spin')} />
        </button>
      </Tip>
    </span>
  );
}

/** No figures: they are on their way, there are none, or their source could not be reached. */
function Nothing({ tab, store }: { tab: Fundamentals; store: MarketStore | null }) {
  const { company, live, loading, none, sources } = tab;
  if (live && loading) {
    return (
      <p data-testid="fundamentals-loading" className="flex items-center justify-center gap-2 py-16 text-ink-muted">
        <LoaderCircle className="size-4 animate-spin" />
        {company === null ? 'Reading the list of companies' : `Reading the reports of ${properName(company.name)}`}
      </p>
    );
  }
  const importFile = (
    <label htmlFor="fundamentals-import" aria-disabled={store === null} className={cn(EMPTY_ACTION, store === null && 'pointer-events-none opacity-45')}>
      Import a file
    </label>
  );
  if (!live) {
    return (
      <EmptyState icon={FileSpreadsheet} title="The desktop app has no live company figures" testId="fundamentals-empty" cli={FUNDAMENTALS_CLI} action={importFile}>
        Open QuantTerminal in the browser for figures from the SEC, or import a file with them (Parquet or CSV) here.
      </EmptyState>
    );
  }
  const error = sources[0]?.error ?? null;
  if (company !== null && error === null) {
    return (
      <EmptyState icon={FileSpreadsheet} title={`No figures for ${company.symbol}`} testId="fundamentals-empty" cli={FUNDAMENTALS_CLI} action={importFile}>
        {none || company.cik !== null ? 'The SEC has no financial statements of it. Funds and some foreign companies file none.' : 'The SEC does not list it.'}
      </EmptyState>
    );
  }
  return (
    <EmptyState
      icon={CloudOff}
      title="The figures could not be loaded"
      testId="fundamentals-empty"
      cli={FUNDAMENTALS_CLI}
      action={
        <button type="button" data-testid="fundamentals-retry" className={EMPTY_ACTION} onClick={tab.refresh}>
          Try again
        </button>
      }
    >
      SEC EDGAR {error === null ? 'did not answer' : withoutName(error)}. It tries again by itself.
    </EmptyState>
  );
}
