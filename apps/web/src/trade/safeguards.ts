/**
 * The limits of an account and its stop as the OMS tells them (`GET /v1/accounts/{id}/safeguards` and
 * the stream), the dollars a person types into a limit, and what the page says about all of it. The
 * OMS alone enforces them: nothing here decides whether an order goes out.
 */

import type { BracketRow } from './orders.ts';
import type { OrderQuestion } from './useOrders.ts';

export interface SafeguardsRow {
  account_id: string;
  /** In dollars, `null` without a limit. */
  daily_loss_limit: number | null;
  max_order_value: number | null;
  day_ends_at: number;
  /** Today's result on real venues and on simulated ones, open positions and fees included. */
  pnl: number;
  simulated_pnl: number;
  /** Markets with an open bracket that are not priced in dollars. */
  not_counted: string[];
  stopped: {
    by: 'user' | 'daily_loss';
    at: number;
    /** When it ends by itself; `null`: when the account is resumed. */
    until: number | null;
    close_positions: boolean;
    /** The day's result as the limit was reached. */
    pnl: number | null;
  } | null;
}

export function isSafeguards(value: unknown): value is SafeguardsRow {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Partial<SafeguardsRow>;
  const limit = (v: unknown) => v === null || typeof v === 'number';
  return typeof row.account_id === 'string' && limit(row.daily_loss_limit) && limit(row.max_order_value) && typeof row.pnl === 'number' && typeof row.simulated_pnl === 'number' && Array.isArray(row.not_counted) && typeof row.stopped === 'object';
}

/** `$1,250.00`, `−$12.30`, with a plus for a gain when `signed`. */
export function dollars(amount: number, signed = false): string {
  const cents = Math.round(Math.abs(amount) * 100) / 100;
  const text = `$${cents.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (cents === 0) return text;
  return amount < 0 ? `−${text}` : signed ? `+${text}` : text;
}

/**
 * The dollars typed into a limit: `null` for an empty box, which is no limit, `undefined` for what is
 * no amount. `1,000` is a thousand and `12,5` twelve and a half; the dialog says what it read.
 */
export function readDollars(text: string): number | null | undefined {
  const typed = text.replace(/[\s$]/g, '');
  if (typed === '') return null;
  const plain = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(',', '') : typed.replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(plain)) return undefined;
  const amount = Number(plain);
  return amount > 0 && amount <= 1e12 ? amount : undefined;
}

/** A moment the OMS counts in UTC, such as the end of a day: `00:00 UTC`, and what the clock here says then if that is something else. */
export function utcTime(ms: number, timeZone?: string): string {
  const at = (zone: string | undefined) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(zone === undefined ? {} : { timeZone: zone }) });
  const [utc, here] = [at('UTC'), at(timeZone)];
  return here === utc ? `${utc} UTC` : `${utc} UTC (${here} your time)`;
}

const waits = (b: BracketRow) => !b.terminal && b.position === 0;
const holds = (b: BracketRow) => !b.terminal && b.position !== 0;
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Why the account takes no orders, and until when; `null` while it takes them. */
export function stoppedText({ stopped }: SafeguardsRow, timeZone?: string): string | null {
  if (stopped === null) return null;
  if (stopped.by === 'user') return stopped.close_positions ? 'Trading is stopped. New orders are refused until you resume.' : 'Trading is stopped. New orders are refused until you resume. Open positions keep their stops and targets.';
  const lost = stopped.pnl === null ? '' : ` with ${dollars(stopped.pnl)} today`;
  return `The daily loss limit was reached${lost}. Orders are cancelled, positions closed, and new orders start again at ${utcTime(stopped.until ?? 0, timeZone)}.`;
}

/** What changed about the stop between two looks, for a notice on one line; `null` when there is nothing to tell. */
export function stopNews(before: SafeguardsRow | null, after: SafeguardsRow, timeZone?: string): string | null {
  const now = after.stopped;
  if (before === null || before.account_id !== after.account_id || (before.stopped?.by ?? null) === (now?.by ?? null)) return null;
  if (now === null) return `Trading is on again for account ${after.account_id}`;
  if (now.by === 'user') return `Trading is stopped for account ${after.account_id}`;
  return `Daily loss limit reached${now.pnl === null ? '' : ` (${dollars(now.pnl)})`}. No new orders until ${utcTime(now.until ?? 0, timeZone)}`;
}

/** What stopping does to these brackets, to agree to first. `real` names the venues that trade real money. */
export function stopQuestion(account: string, brackets: readonly BracketRow[], real: readonly string[]): OrderQuestion {
  const [waiting, held] = [brackets.filter(waits).length, brackets.filter(holds).length];
  const steps = [...(waiting > 0 ? [`cancels ${count(waiting, 'waiting order')}`] : []), ...(held > 0 ? [`closes ${count(held, 'position')} at the market`] : []), `refuses new orders for account ${account} until you resume`];
  const list = steps.length === 1 ? steps[0] : `${steps.slice(0, -1).join(', ')} and ${steps.at(-1)}`;
  const money = real.length === 0 ? '' : ` ${real.join(' and ')} ${real.length === 1 ? 'is a real account' : 'are real accounts'}.`;
  return {
    title: 'Stop trading?',
    text: `This ${list}.${money}${held > 0 ? ' You can also keep your positions, with their stops and targets on.' : ''}`,
    action: held > 0 ? 'Stop and close positions' : 'Stop trading',
    ...(held > 0 ? { second: 'Stop, keep positions' } : {}),
    no: 'Keep trading',
    ends: true,
  };
}

/** Closing what an earlier stop left open. */
export function closeAllQuestion(brackets: readonly BracketRow[]): OrderQuestion {
  const held = brackets.filter(holds).length;
  return { title: 'Close all positions?', text: `This closes ${count(held, 'position')} at the market and cancels their stops and targets.`, action: 'Close positions', no: 'Keep them', ends: true };
}

export const holdsPositions = (brackets: readonly BracketRow[]): boolean => brackets.some(holds);
