/**
 * The first tour: three things to do on the real app, one after the other. This is what each step
 * says, which control it points at and when it is done, apart from how the card is drawn.
 */

import type { Size } from '../ui/place.ts';
import { EDGE, inside } from '../ui/place.ts';

export const STEPS = ['symbol', 'indicator', 'trade', 'end'] as const;
export type TourStep = (typeof STEPS)[number];
/** Steps with something to do; the last one only says goodbye. */
export const TASKS = STEPS.length - 1;

/** What the tour looks at to know what the user has done and what is on screen. */
export interface TourFacts {
  phone: boolean;
  /** The page over the chart, `null` while the chart is on screen. */
  page: string | null;
  /** The market of the active chart, and the same once its bars are there. */
  market: string | null;
  charted: string | null;
  /** Indicators on all charts together. */
  indicators: number;
  oms: 'signed-out' | 'connecting' | 'connected' | 'unreachable';
  /** Where new orders go, and whether that trades play money. */
  venue: string;
  simulated: boolean;
  stopped: boolean;
  /** The chart's market as the order server names it. */
  symbol: string;
  /** Orders and positions at work, `null` until the order server has listed them. */
  orders: readonly string[] | null;
}

/** Whether what happened between two looks is what `step` asked for. `begun`: how things stood when the step came up. */
export function reached(step: TourStep, begun: TourFacts, before: TourFacts, now: TourFacts): boolean {
  switch (step) {
    case 'symbol':
      // The bars of the market that was there already may arrive late, after a reload.
      return now.charted !== null && now.charted !== begun.market;
    case 'indicator':
      return now.indicators > before.indicators;
    case 'trade':
      return before.orders !== null && now.orders !== null && now.orders.some((id) => !before.orders?.includes(id));
    case 'end':
      return false;
  }
}

/** Whether the user can go on without doing the step: the chart has what it asks for already. */
export function has(step: TourStep, now: TourFacts): boolean {
  if (step === 'symbol') return now.charted !== null;
  if (step === 'indicator') return now.indicators > 0;
  return step === 'trade' && (now.orders?.length ?? 0) > 0;
}

export const nextStep = (step: TourStep): TourStep => STEPS[STEPS.indexOf(step) + 1] ?? 'end';
export const readStep = (raw: string | null): TourStep | null => STEPS.find((s) => s === raw) ?? null;

export interface TourCardText {
  title: string;
  text: string;
  /** A line for the terminal, with a button that copies it. */
  command?: string;
  /** Test ids of the controls the card may point at: the first one on screen that can be pressed is it. */
  at: readonly string[];
  /** A control inside the phone's sheet of tools, marked while that sheet is open. */
  inSheet?: string;
}

/** Shows the token of the order server that `scripts/start.sh` runs. */
export const TOKEN_COMMAND = 'cat ~/.quantterminal/oms.token';
export const START_COMMAND = 'bash scripts/start.sh';
/** The markets `scripts/start.sh` sets the paper account up for. */
const PAPER_MARKETS: readonly string[] = ['BTC-USDT', 'ETH-USDT', 'SOL-USDT'];

function tradeText(f: TourFacts): TourCardText {
  const open = f.phone ? 'Tap the two arrows' : 'Press Trade';
  const ticket = f.phone ? ['phone-trade'] : ['trade-button'];
  if (f.oms === 'unreachable') {
    return {
      title: 'The order server is not running',
      text: f.phone ? 'Start it on your computer with this command, in the folder of WickXC. Then open Tools, Order server and tap Check again.' : 'Start it with this command, in the folder of WickXC. Then open this menu and press Check again.',
      command: START_COMMAND,
      at: f.phone ? ['oms-refresh', 'phone-more'] : ['oms-menu'],
      inSheet: 'oms-menu',
    };
  }
  if (f.oms !== 'connected') {
    const way = !f.phone ? 'Press Connect OMS and paste' : f.page === 'account' ? 'Paste' : `${f.page === 'trade' ? 'Tap' : 'Tap the two arrows, then'} Connect OMS and paste`;
    return {
      title: 'Sign in to trade on paper',
      text: `Paper trades use play money. An order server on your computer keeps them. ${way} the token that this command prints${f.phone ? ' there' : ''}:`,
      command: TOKEN_COMMAND,
      at: f.phone ? ['trade-connect-oms-button', 'phone-trade'] : ['oms-menu'],
    };
  }
  if (f.stopped) return { title: 'Trading is stopped', text: `This account takes no new orders. ${open} to see why and to resume.`, at: ticket };
  if (!f.simulated) return { title: 'Switch to play money', text: `New orders go to ${f.venue}, a real account. ${open} and change the venue to paper.`, at: ticket };
  const other = PAPER_MARKETS.includes(f.symbol) ? '' : ' The paper account starts with BTC, ETH and SOL against USDT, so chart one of those if the server refuses this market.';
  if (!f.phone) {
    return { title: 'Place a paper trade', text: `Press Buy. You buy at the live price with play money, with a stop 0.5% below and a target 1% above.${other}`, at: ['quick-order'] };
  }
  if (f.page === 'trade') return { title: 'Place a paper trade', text: `Tap ±1% to fill in a target and a stop, then tap the Buy button. You trade play money.${other}`, at: ['trade-submit', 'trade-exits'] };
  // Signing in leads back to where the user came from: the ticket or the chart.
  if (f.page === 'account') return { title: 'You are signed in', text: 'Go back to place your paper trade.', at: ['phone-back'] };
  return { title: 'Place a paper trade', text: 'Tap the two arrows to open the order ticket. You trade play money.', at: ticket };
}

/** What the card of `step` says now. `traded`: the user placed an order on the tour. */
export function cardOf(step: TourStep, f: TourFacts, traded: boolean): TourCardText {
  const press = f.phone ? 'Tap' : 'Press';
  switch (step) {
    case 'symbol':
      return {
        title: 'Pick a market',
        text: `${press} the symbol and search for BTC. ${f.phone ? 'Tap' : 'Click'} BTCUSDT to chart it with live prices from Binance. You need no account.`,
        at: f.phone ? ['phone-symbol'] : ['symbol-search'],
      };
    case 'indicator':
      return {
        title: 'Add an indicator',
        text: `${f.phone ? 'Tap the three dots, then Indicators.' : 'Press Indicators.'} Pick one, such as EMA, and close the list to see it on the chart.`,
        at: f.phone ? ['phone-more'] : ['indicators-button'],
        inSheet: 'indicators-button',
      };
    case 'trade':
      return tradeText(f);
    case 'end':
      return {
        title: traded ? 'Your trade is on the chart' : 'You finished the tour',
        text: `${traded ? 'Drag its stop or its target to move them. The X on its label closes the position. ' : ''}${
          f.phone ? 'Tools has a Help page' : 'The question mark opens the help page'
        }, which explains each tool${f.phone ? '' : ', lists the keyboard shortcuts'} and says what to do when something breaks.`,
        at: f.phone ? ['phone-more'] : ['help-button'],
        inSheet: 'tool-help',
      };
  }
}

export interface Box extends Size {
  x: number;
  y: number;
}

/** Between the control and the card: room for the ring and the card's point. */
const GAP = 16;
/** The point keeps clear of the card's round corners. */
const CORNER = 18;

export interface CardPlace {
  x: number;
  y: number;
  /** Which side of the control the card is on; `docked` at the bottom of the page, pointing at nothing. */
  side: 'below' | 'above' | 'docked';
  /** Where along the card its point is. */
  point: number;
}

/** Where a card of `size` goes beside `target`: under it if it fits, else over it, else at the bottom of the page. */
export function placeCard(target: Box | null, size: Size, page: Size): CardPlace {
  const dock = (): CardPlace => ({ ...inside({ x: (page.width - size.width) / 2, y: page.height }, size, page), side: 'docked', point: 0 });
  if (target === null) return dock();
  const under = target.y + target.height + GAP;
  const over = target.y - GAP - size.height;
  const side = under + size.height + EDGE <= page.height ? 'below' : over >= EDGE ? 'above' : null;
  if (side === null) return dock();
  const middle = target.x + target.width / 2;
  // The card starts near the control's left edge, as a menu would, and moves in from the right edge of the page.
  const { x, y } = inside({ x: Math.min(target.x, middle - CORNER), y: side === 'below' ? under : over }, size, page);
  return { x, y, side, point: Math.round(Math.min(size.width - CORNER, Math.max(CORNER, middle - x))) };
}
