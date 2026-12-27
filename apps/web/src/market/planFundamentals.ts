import type { FundamentalRow } from '@quantterminal/sdk';

/** Rows of the SEC's figures, stated or calculated, by the page or by the command line. */
const fromSec = (row: FundamentalRow): boolean => row.source.startsWith('sec-edgar');
const keyOf = (row: FundamentalRow): string => `${row.metric}|${row.fiscal_period}|${row.period_end}`;

const same = (a: FundamentalRow, b: FundamentalRow): boolean =>
  a.value === b.value && a.unit === b.unit && a.form === b.form && a.filed === b.filed && a.source === b.source && a.fiscal_year === b.fiscal_year && a.cik === b.cik;

/** What to change in the lake so that a company's stored figures are the SEC's newest. Figures imported from another source stay. */
export function planFundamentals(stored: readonly FundamentalRow[], fresh: readonly FundamentalRow[]): { write: FundamentalRow[]; remove: FundamentalRow[] } {
  const known = new Map(stored.map((row) => [keyOf(row), row]));
  const wanted = new Set(fresh.map(keyOf));
  return {
    write: fresh.filter((row) => {
      const before = known.get(keyOf(row));
      return before === undefined || (fromSec(before) && !same(before, row));
    }),
    remove: stored.filter((row) => fromSec(row) && !wanted.has(keyOf(row))),
  };
}
