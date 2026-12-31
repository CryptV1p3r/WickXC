import { describe, expect, it } from 'vitest';

import { cardOf, has, nextStep, placeCard, reached, readStep, STEPS, TASKS, type TourFacts } from './steps.ts';

const start: TourFacts = {
  ...{ phone: false, page: null, market: null, charted: null, indicators: 0, oms: 'signed-out', venue: 'paper', simulated: true, stopped: false, symbol: '', orders: null },
};
const facts = (change: Partial<TourFacts>): TourFacts => ({ ...start, ...change });
const BTC = 'BTCUSDT@binance';

describe('what ends a step', () => {
  it('a market whose bars are there, but not the one that was there when the step began', () => {
    expect(reached('symbol', start, start, facts({ market: BTC }))).toBe(false);
    expect(reached('symbol', start, facts({ market: BTC }), facts({ market: BTC, charted: BTC }))).toBe(true);
    // A reload: the market is known at once and its bars come later.
    const reloaded = facts({ market: BTC });
    expect(reached('symbol', reloaded, reloaded, facts({ market: BTC, charted: BTC }))).toBe(false);
    expect(has('symbol', facts({ market: BTC, charted: BTC }))).toBe(true);
    expect(reached('symbol', reloaded, reloaded, facts({ market: 'BTC@hyperliquid', charted: 'BTC@hyperliquid' }))).toBe(true);
  });

  it('one indicator more than before, also after some were taken away', () => {
    expect(reached('indicator', start, start, facts({ indicators: 1 }))).toBe(true);
    expect(reached('indicator', facts({ indicators: 3 }), facts({ indicators: 3 }), start)).toBe(false);
    expect(reached('indicator', facts({ indicators: 3 }), start, facts({ indicators: 1 }))).toBe(true);
    expect([has('indicator', start), has('indicator', facts({ indicators: 1 }))]).toEqual([false, true]);
  });

  it('a new order, not the ones the order server lists after the sign-in', () => {
    const old = facts({ oms: 'connected', orders: ['a'] });
    expect(reached('trade', start, start, old)).toBe(false);
    expect(reached('trade', start, old, facts({ orders: ['b', 'a'] }))).toBe(true);
    expect(reached('trade', start, old, facts({ orders: [] }))).toBe(false);
    expect([has('trade', start), has('trade', old)]).toEqual([false, true]);
  });

  it('goes from step to step and stays at the last one', () => {
    expect(STEPS.map(nextStep)).toEqual(['indicator', 'trade', 'end', 'end']);
    expect(TASKS).toBe(3);
    expect(reached('end', start, start, facts({ charted: BTC, indicators: 2 }))).toBe(false);
    expect([readStep('trade'), readStep('over'), readStep(null)]).toEqual(['trade', null, null]);
  });
});

describe('what the card says', () => {
  const trade = (change: Partial<TourFacts>) => cardOf('trade', facts({ symbol: 'BTC-USDT', ...change }), false);

  it('leads through the sign-in to the trade', () => {
    expect(trade({})).toMatchObject({ title: 'Sign in to trade on paper', command: 'cat ~/.quantterminal/oms.token', at: ['oms-menu'] });
    expect(trade({ oms: 'connecting' }).title).toBe('Sign in to trade on paper');
    expect(trade({ oms: 'unreachable' })).toMatchObject({ title: 'The order server is not running', command: 'bash scripts/start.sh', at: ['oms-menu'] });
    expect(trade({ oms: 'connected' })).toMatchObject({ title: 'Place a paper trade', at: ['quick-order'] });
    expect(trade({ oms: 'connected' }).command).toBeUndefined();
  });

  it('never sends anybody to a button that trades real money or does nothing', () => {
    const real = trade({ oms: 'connected', venue: 'hyperliquid', simulated: false });
    expect(real.text).toContain('hyperliquid, a real account');
    expect(real.at).toEqual(['trade-button']);
    expect(trade({ oms: 'connected', stopped: true })).toMatchObject({ title: 'Trading is stopped', at: ['trade-button'] });
    // The paper account of a fresh start knows three markets.
    expect(trade({ oms: 'connected' }).text).not.toContain('SOL');
    expect(trade({ oms: 'connected', symbol: 'DOGE-USDT' }).text).toContain('BTC, ETH and SOL against USDT');
  });

  it('follows the user over the pages of a phone', () => {
    const phone = (change: Partial<TourFacts>) => trade({ phone: true, ...change });
    expect(phone({}).text).toContain('Tap the two arrows, then Connect OMS');
    expect(phone({ page: 'trade' }).text).toContain('Tap Connect OMS');
    expect(phone({ page: 'account' }).text).not.toContain('Connect OMS');
    expect(phone({ page: 'account', oms: 'connected' })).toMatchObject({ title: 'You are signed in', at: ['phone-back'] });
    expect(phone({ page: 'trade', oms: 'connected' }).at).toEqual(['trade-submit', 'trade-exits']);
    expect(phone({ oms: 'connected' }).at).toEqual(['phone-trade']);
  });

  it('ends with the trade only if there was one', () => {
    expect(cardOf('end', start, true).title).toBe('Your trade is on the chart');
    expect(cardOf('end', start, false).title).toBe('You finished the tour');
    expect(cardOf('end', start, false).text).not.toContain('Drag');
  });
});

describe('where the card goes', () => {
  const size = { width: 300, height: 160 };
  const page = { width: 1280, height: 720 };

  it('under the control, its point at the middle of it', () => {
    const place = placeCard({ x: 200, y: 40, width: 100, height: 30 }, size, page);
    expect(place).toMatchObject({ side: 'below', x: 200, y: 86, point: 50 });
  });

  it('over it at the bottom of the page, and inside the page at its right edge', () => {
    const place = placeCard({ x: 1200, y: 660, width: 60, height: 40 }, size, page);
    expect(place.side).toBe('above');
    expect(place.y + size.height).toBeLessThan(660);
    expect(place.x + size.width).toBeLessThanOrEqual(page.width);
    expect(place.x + place.point).toBe(1230);
  });

  it('at the bottom, pointing at nothing, without a control or without room beside it', () => {
    const docked = placeCard(null, size, page);
    expect(docked).toMatchObject({ side: 'docked', x: 490 });
    expect(docked.y + size.height).toBeLessThanOrEqual(page.height);
    expect(placeCard({ x: 0, y: 60, width: 1280, height: 600 }, size, page).side).toBe('docked');
  });
});
