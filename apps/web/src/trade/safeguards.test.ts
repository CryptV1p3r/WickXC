import { describe, expect, it } from 'vitest';

import type { BracketRow } from './orders.ts';
import { closeAllQuestion, dollars, holdsPositions, isSafeguards, readDollars, stopNews, stopQuestion, stoppedText, utcTime, type SafeguardsRow } from './safeguards.ts';

const MIDNIGHT = Date.UTC(2027, 0, 1);

function account(patch: Partial<SafeguardsRow> = {}): SafeguardsRow {
  return { account_id: 'paper', daily_loss_limit: 500, max_order_value: null, day_ends_at: MIDNIGHT, pnl: 0, simulated_pnl: -12.3, not_counted: [], stopped: null, ...patch };
}
const byUser = (close_positions = true) => account({ stopped: { by: 'user', at: 1, until: null, close_positions, pnl: null } });
const byLoss = account({ stopped: { by: 'daily_loss', at: 1, until: MIDNIGHT, close_positions: true, pnl: -512.3 } });

function bracket(position: number, terminal = false): BracketRow {
  const order = { order_id: 'b', account_id: 'paper', venue: 'paper', symbol: 'BTC-USDT', side: 'BUY' as const, entry_type: 'LIMIT', entry_price: 100, qty: 1, take_profit_legs: [], stop_loss_leg: { stop_price: 95, status: 'PENDING' } };
  return { order, state: 'ENTRY_SUBMITTED', terminal, position, entry_avg: null, realized_pnl: 0, last_price: null };
}

describe('dollars', () => {
  it('writes cents, thousands and the sign, and never a minus zero', () => {
    expect([dollars(1250), dollars(-12.3), dollars(-0.001), dollars(7, true), dollars(-7, true), dollars(0, true)]).toEqual(['$1,250.00', '−$12.30', '$0.00', '+$7.00', '−$7.00', '$0.00']);
  });

  it('reads what people type', () => {
    const read = { '500': 500, ' $1,000 ': 1000, '1,250,000.5': 1_250_000.5, '12,5': 12.5, '12.50': 12.5, '.5': 0.5, '1 000': 1000 };
    for (const [text, amount] of Object.entries(read)) expect(readDollars(text), text).toBe(amount);
    for (const text of ['', '  ', '$']) expect(readDollars(text), text).toBeNull();
    for (const text of ['0', '-5', '1e3', 'ten', '1,00,000', '1.2.3', '2000000000000', 'Infinity', '.']) expect(readDollars(text), text).toBeUndefined();
  });
});

describe('the stop', () => {
  it('names the end of the day in UTC and, where it differs, here', () => {
    expect(utcTime(MIDNIGHT, 'UTC')).toBe('00:00 UTC');
    expect(utcTime(MIDNIGHT, 'Europe/Lisbon')).toBe('00:00 UTC');
    expect(utcTime(MIDNIGHT, 'America/New_York')).toBe('00:00 UTC (19:00 your time)');
  });

  it('says why no order goes out and until when', () => {
    expect(stoppedText(account())).toBeNull();
    expect(stoppedText(byUser())).toBe('Trading is stopped. New orders are refused until you resume.');
    expect(stoppedText(byUser(false))).toMatch(/Open positions keep their stops and targets\.$/);
    expect(stoppedText(byLoss, 'UTC')).toBe('The daily loss limit was reached with −$512.30 today. Orders are cancelled, positions closed, and new orders start again at 00:00 UTC.');
  });

  it('is news when it begins or ends, not on the first look or for another account', () => {
    expect(stopNews(null, byUser())).toBeNull();
    expect(stopNews(account(), account({ pnl: -5 }))).toBeNull();
    expect(stopNews(account(), byUser())).toMatch(/^Trading is stopped/);
    expect(stopNews(account(), byLoss, 'UTC')).toBe('Daily loss limit reached (−$512.30). No new orders until 00:00 UTC');
    expect(stopNews(byUser(), byUser(false))).toBeNull();
    expect(stopNews(byUser(), byLoss)).toMatch(/^Daily loss limit reached/);
    expect(stopNews(byLoss, account())).toBe('Trading is on again for account paper');
    expect(stopNews(byUser(), account({ account_id: 'other' }))).toBeNull();
  });

  it('asks with what it will do', () => {
    const both = stopQuestion('main', [bracket(0), bracket(1), bracket(2), bracket(3, true)], ['hyperliquid']);
    expect(both.text).toBe('This cancels 1 waiting order, closes 2 positions at the market and refuses new orders for account main until you resume. hyperliquid is a real account. You can also keep your positions, with their stops and targets on.');
    expect([both.action, both.second, both.no]).toEqual(['Stop and close positions', 'Stop, keep positions', 'Keep trading']);
    const idle = stopQuestion('main', [], []);
    expect(idle.text).toBe('This refuses new orders for account main until you resume.');
    expect([idle.action, idle.second]).toEqual(['Stop trading', undefined]);
    expect(stopQuestion('main', [bracket(0), bracket(0)], []).text).toBe('This cancels 2 waiting orders and refuses new orders for account main until you resume.');
    expect(closeAllQuestion([bracket(1), bracket(0)]).text).toMatch(/^This closes 1 position at/);
    expect([holdsPositions([bracket(0), bracket(1, true)]), holdsPositions([bracket(1)])]).toEqual([false, true]);
  });
});

it('takes only what the OMS sends', () => {
  expect(isSafeguards(account())).toBe(true);
  expect(isSafeguards(byLoss)).toBe(true);
  for (const bad of [null, 'x', {}, { ...account(), pnl: '1' }, { ...account(), stopped: undefined }, { ...account(), daily_loss_limit: undefined }]) expect(isSafeguards(bad)).toBe(false);
});
