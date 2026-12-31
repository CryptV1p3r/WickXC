/**
 * The brackets and positions of one OMS account, shared by the trade ticket and the charts: the
 * OMS sends every change over its stream, and the lists are read again now and then in case one
 * was missed. Moving or closing a line shows at once and goes back if the OMS refuses; anything
 * that reaches a real account, and closing a position or turning it around, is asked about first.
 * On a simulated venue the Sell and Buy buttons of a chart send a market order at once.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { OmsSession } from '../oms/session.tsx';
import { omsSocketBase, socketProtocols } from '../oms/socket.ts';
import { OmsError, omsRequest } from '../screener/omsAlerts.ts';
import { defaultExits, linesOf, moveProblem, moveRequest, newsOf, placedText, qtyText, withBracket, withFills, type BracketRow, type FillRow, type OrderLine, type Side } from './orders.ts';
import { defaultQty, loadQuantities, readQty, saveQuantities, withQty, type Quantities } from './quantity.ts';
import { closeAllQuestion, isSafeguards, stopNews, stopQuestion, type SafeguardsRow } from './safeguards.ts';

/** `PortfolioPosition` as the OMS returns it. */
export interface PositionRow {
  position_id: string;
  venue: string;
  symbol: string;
  net_qty: number;
  avg_entry: number;
  mark_price: number;
  unrealized_pnl: number;
  realized_pnl: number;
}

/** Something to agree to before it is sent. */
export interface OrderQuestion {
  title: string;
  text: string;
  action: string;
  /** Another way to do it, if there is one. */
  second?: string;
  /** What the button that changes nothing says. */
  no?: string;
  /** Closing or cancelling, as opposed to moving. */
  ends: boolean;
}

export type OrderAnswer = 'yes' | 'second' | 'no';

export interface Orders {
  account: string;
  setAccount: (account: string) => void;
  /** The venue new orders go to. */
  venue: string;
  setVenue: (venue: string) => void;
  /** Signed in: brackets can be sent. */
  ready: boolean;
  /** The OMS answers, so an order sent now is placed. */
  connected: boolean;
  /** Orders to the venue trade no real money, so a chart may send them without asking. */
  simulated: boolean;
  /** The quantity of the next order in a market, as typed; `price` sets the first one. */
  qtyOf: (symbol: string, price: number | null) => string;
  setQty: (symbol: string, text: string) => void;
  /**
   * Sends a market order with the default stop and target around `price`, the live price of the
   * market; `null` asks the OMS for it. One order at a time: `placing` until it is answered.
   */
  place: (symbol: string, side: Side, qty: string, price: number | null) => void;
  placing: boolean;
  /** The OMS has listed the account's brackets since it was chosen: none means none. */
  loaded: boolean;
  brackets: readonly BracketRow[];
  positions: readonly PositionRow[];
  /** What the account traded, newest first. */
  fills: readonly FillRow[];
  /** Every line of the brackets, where the user just put it when that is still under way. */
  lines: readonly OrderLine[];
  /** Lines whose change the OMS has not answered yet. */
  busy: ReadonlySet<string>;
  error: string | null;
  refresh: () => Promise<void>;
  /** Moves a line; `last` is the market's price on the chart. */
  move: (line: OrderLine, price: number, last: number | null) => void;
  /** Takes a waiting entry back, or closes the position. */
  close: (line: OrderLine) => void;
  /** Closes the position and opens the same quantity the other way. */
  reverse: (line: OrderLine) => void;
  /** Takes the question back without an answer: nothing is sent. */
  dropQuestion: () => void;
  question: OrderQuestion | null;
  answer: (answer: OrderAnswer) => void;
  /** The account's limits, today's result and its stop; `null` until the OMS has said, or if it is too old to know them. */
  safeguards: SafeguardsRow | null;
  /** Replaces both limits. Gives the reason if the OMS refuses, `null` when they hold. */
  setLimits: (dailyLoss: number | null, largestOrder: number | null) => Promise<string | null>;
  /** Asks, then cancels every order, closes every position and refuses new orders. */
  stopTrading: () => void;
  /** Asks, then closes the positions that a stop left open. */
  closeAll: () => void;
  resumeTrading: () => void;
  /** A stop or a resume is under way. */
  stopping: boolean;
}

const ACCOUNT_KEY = 'qt.trade.account';
/** Reading the lists again: while the stream is open, and while it is not. */
const POLL_MS = { open: 15_000, closed: 3_000 };
/** Prices of the market arrive many times a second: the page takes them in groups. */
const GATHER_MS = 200;
const RETRY_MS = { first: 1_000, most: 30_000 };
const MOST_FILLS = 1_000;
/** Prices move today's result: it is read again this often at most. */
const SAFEGUARDS_MS = 2_000;
/** A venue may report a fill this long after it happened. */
const LATE_FILL_MS = 15 * 60_000;
const NONE: ReadonlySet<string> = new Set();

const storedAccount = (): string => {
  try {
    return window.localStorage.getItem(ACCOUNT_KEY) || 'paper';
  } catch {
    return 'paper';
  }
};
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isBracket = (value: unknown): value is BracketRow => typeof value === 'object' && value !== null && typeof (value as BracketRow).order?.order_id === 'string' && Array.isArray((value as BracketRow).order.take_profit_legs);

/** `notice` shows a message, one that `stays` until it is closed; `onFill` hears that something was bought or sold since the last look. */
export function useOrders(session: OmsSession, notice: (text: string, stays?: boolean) => void, onFill: () => void): Orders {
  const { connection: oms, status, venues } = session;
  const [account, setAccountState] = useState(storedAccount);
  const [venue, setVenue] = useState('paper');
  const [quantities, setQuantities] = useState<Quantities>(loadQuantities);
  const [placing, setPlacing] = useState(false);
  const [brackets, setBrackets] = useState<readonly BracketRow[]>([]);
  const [positions, setPositions] = useState<readonly PositionRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [fills, setFills] = useState<readonly FillRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  /** Where lines were dragged to, until the OMS has answered. */
  const [moved, setMoved] = useState<ReadonlyMap<string, number>>(new Map());
  const [closing, setClosing] = useState<ReadonlySet<string>>(NONE);
  const [asked, setAsked] = useState<{ question: OrderQuestion; run: (answer: 'yes' | 'second') => void; drop: () => void } | null>(null);
  const [safeguards, setSafeguards] = useState<SafeguardsRow | null>(null);
  const [stopping, setStopping] = useState(false);
  const ready = oms.token !== '' && status !== 'signed-out';
  const say = useRef(notice);
  say.current = notice;
  const filled = useRef(onFill);
  filled.current = onFill;
  const known = useRef<readonly BracketRow[]>([]);
  /** The fills read so far, `null` before the first answer; a new object for each account. */
  const traded = useRef<{ fills: readonly FillRow[] | null }>({ fills: null });

  const setAccount = useCallback((next: string) => {
    setAccountState(next);
    try {
      window.localStorage.setItem(ACCOUNT_KEY, next);
    } catch {
      // Storage unavailable: the choice lasts for this page.
    }
  }, []);

  const show = useCallback((rows: readonly BracketRow[]) => {
    known.current = rows;
    setBrackets(rows);
  }, []);
  /** Takes in one bracket as the OMS says it is now, and tells what happened to it. */
  const take = useCallback(
    (row: BracketRow) => {
      const before = known.current.find((r) => r.order.order_id === row.order.order_id);
      if (before !== undefined && (before.updated_at ?? 0) > (row.updated_at ?? 0)) return;
      const news = newsOf(before, row);
      if (news !== null) say.current(news);
      show(withBracket(known.current, row));
    },
    [show],
  );

  const readFills = useCallback(async () => {
    const mine = traded.current;
    const since = mine.fills?.[0] === undefined ? '' : `&since=${mine.fills[0].ts - LATE_FILL_MS}`;
    // An OMS from before there was such a list has none: the chart goes without arrows.
    const sent = await omsRequest<FillRow[]>(oms, 'GET', `/v1/accounts/${encodeURIComponent(account)}/fills?limit=${MOST_FILLS}${since}`).catch(() => null);
    if (sent === null || traded.current !== mine) return;
    const [before, after] = [mine.fills, withFills(mine.fills ?? [], sent)];
    mine.fills = after;
    if (after === before) return;
    setFills(after);
    if (before !== null) filled.current();
  }, [oms, account]);

  /** The last word on the account's limits. What was asked for before the one that is `shown` is out of date and left out. */
  const guard = useRef<{ row: SafeguardsRow | null; asked: number; shown: number; next: number }>({ row: null, asked: 0, shown: 0, next: 0 });
  const chosen = useRef(account);
  chosen.current = account;
  const takeSafeguards = useCallback((row: SafeguardsRow | null, asked = ++guard.current.asked) => {
    if (asked < guard.current.shown || (row !== null && row.account_id !== chosen.current)) return;
    const news = row === null ? null : stopNews(guard.current.row, row);
    guard.current.row = row;
    guard.current.shown = asked;
    setSafeguards(row);
    // The cancels and closes that follow must not push this one off the screen.
    if (news !== null) say.current(news, row?.stopped?.by === 'daily_loss');
  }, []);
  const readSafeguards = useCallback(async () => {
    const id = ++guard.current.asked;
    guard.current.next = Date.now() + SAFEGUARDS_MS;
    const row = await omsRequest<unknown>(oms, 'GET', `/v1/accounts/${encodeURIComponent(account)}/safeguards`).catch(() => undefined);
    if (isSafeguards(row)) takeSafeguards(row, id);
  }, [oms, account, takeSafeguards]);

  const reading = useRef(0);
  const refresh = useCallback(async () => {
    if (!ready) return;
    const id = ++reading.current;
    void readFills();
    void readSafeguards();
    try {
      const own = encodeURIComponent(account);
      const [rows, held] = await Promise.all([
        omsRequest<BracketRow[]>(oms, 'GET', `/v1/brackets?account_id=${own}&active=true&limit=100`),
        omsRequest<PositionRow[]>(oms, 'GET', `/v1/accounts/${own}/positions`),
      ]);
      if (id !== reading.current) return;
      const listed = new Set(rows.map((r) => r.order.order_id));
      const missing = known.current.filter((r) => !listed.has(r.order.order_id));
      for (const row of rows) take(row);
      setPositions(held);
      setLoaded(true);
      setError(null);
      // One that is no longer listed has ended, or came in while the list was on its way.
      for (const { order } of missing) {
        const row = await omsRequest<BracketRow>(oms, 'GET', `/v1/brackets/${encodeURIComponent(order.order_id)}`).catch((e: unknown) => (e instanceof OmsError && e.status === 404 ? null : undefined));
        if (id !== reading.current) return;
        if (row === null) show(known.current.filter((r) => r.order.order_id !== order.order_id));
        else if (row !== undefined) take(row);
      }
    } catch (e) {
      if (id === reading.current) setError(message(e));
    }
  }, [oms, account, ready, take, show, readFills, readSafeguards]);

  // Another account or OMS starts empty, and without news of brackets it had before.
  useEffect(() => {
    show([]);
    setPositions([]);
    setLoaded(false);
    traded.current = { fills: null };
    setFills([]);
    setError(null);
    setMoved(new Map());
    setClosing(NONE);
    setAsked(null);
    takeSafeguards(null);
    void refresh();
  }, [refresh, show, takeSafeguards]);
  useEffect(() => {
    if (!ready) return undefined;
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void refresh(), streaming ? POLL_MS.open : POLL_MS.closed);
    return () => window.clearInterval(timer);
  }, [refresh, ready, streaming]);

  // The stream: every committed state of a bracket, as it happens.
  useEffect(() => {
    if (!ready) return undefined;
    let socket: WebSocket | null = null;
    let [retry, gather, later, wait]: [number, number, number, number] = [0, 0, 0, RETRY_MS.first];
    let ended = false;
    const latest = new Map<string, BracketRow>();
    const flush = () => {
      gather = 0;
      const rows = [...latest.values()];
      latest.clear();
      let news = false;
      for (const row of rows) {
        const before = known.current.find((r) => r.order.order_id === row.order.order_id);
        news ||= before === undefined || before.position !== row.position || before.terminal !== row.terminal;
        take(row);
      }
      if (news) void refresh();
      // Prices moved today's result. The last price before a quiet spell counts too, so the read is put off, never dropped.
      if (later === 0)
        later = window.setTimeout(() => {
          later = 0;
          void readSafeguards();
        }, Math.max(0, guard.current.next - Date.now()));
    };
    const open = () => {
      socket = new WebSocket(omsSocketBase(oms, '/v1/stream'), socketProtocols(oms));
      socket.onopen = () => {
        wait = RETRY_MS.first;
        setStreaming(true);
      };
      socket.onmessage = (event: MessageEvent<unknown>) => {
        let sent: unknown;
        try {
          sent = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const { type, data } = (sent ?? {}) as { type?: unknown; data?: unknown };
        if (type === 'safeguards' && isSafeguards(data)) takeSafeguards(data);
        if (type !== 'bracket' || !isBracket(data) || data.order.account_id !== account) return;
        latest.set(data.order.order_id, data);
        if (gather === 0) gather = window.setTimeout(flush, GATHER_MS);
      };
      socket.onclose = () => {
        setStreaming(false);
        if (ended) return;
        retry = window.setTimeout(open, wait);
        wait = Math.min(RETRY_MS.most, wait * 2);
      };
    };
    open();
    return () => {
      ended = true;
      window.clearTimeout(retry);
      window.clearTimeout(gather);
      window.clearTimeout(later);
      socket?.close();
      setStreaming(false);
    };
  }, [oms, account, ready, take, refresh, takeSafeguards, readSafeguards]);

  const lines = useMemo(
    () =>
      brackets.flatMap((b) => {
        const own = linesOf(b);
        if (moved.size === 0) return own;
        const entry = own.find((l) => l.part === 'entry');
        const to = entry === undefined ? undefined : moved.get(entry.id);
        const by = entry === undefined || to === undefined ? 0 : to - entry.price;
        return own.map((l) => {
          const price = moved.get(l.id) ?? l.price + by;
          return price === l.price && by === 0 ? l : { ...l, price, from: l.from + by };
        });
      }),
    [brackets, moved],
  );
  const busy = useMemo((): ReadonlySet<string> => (moved.size === 0 && closing.size === 0 ? NONE : new Set([...moved.keys(), ...closing])), [moved, closing]);

  const isReal = (name: string) => (venues === null ? name !== 'paper' : !venues.simulated.includes(name));
  const real = (line: OrderLine) => isReal(line.venue);
  const latestLines = useRef(lines);
  latestLines.current = lines;

  const move = (line: OrderLine, price: number, last: number | null) => {
    const problem = moveProblem(line, price, last, latestLines.current);
    if (problem !== null) return say.current(problem);
    const forget = () =>
      setMoved((old) => {
        const next = new Map(old);
        next.delete(line.id);
        return next;
      });
    const run = async () => {
      const { path, body } = moveRequest(line, price);
      try {
        take(await omsRequest<BracketRow>(oms, 'PATCH', path, body));
      } catch (e) {
        say.current(`The ${line.part} stayed where it was: ${message(e)}`);
      }
      forget();
    };
    setMoved((old) => new Map(old).set(line.id, price));
    if (!real(line)) return void run();
    setAsked({
      question: { title: `Move the ${line.part}?`, text: `${line.name} ${qtyText(line.qty)} ${line.symbol} goes from ${line.price} to ${price} on ${line.venue}, a real account.`, action: 'Move it', ends: false },
      run: () => void run(),
      drop: forget,
    });
  };

  /** Sends something about a line, which is marked as busy until the answer is there. */
  const send = async (line: OrderLine, work: () => Promise<void>) => {
    setClosing((old) => new Set(old).add(line.id));
    try {
      await work();
    } catch (e) {
      say.current(message(e));
    }
    setClosing((old) => {
      const next = new Set(old);
      next.delete(line.id);
      return next;
    });
  };
  const pathOf = (line: OrderLine, what: string) => `/v1/brackets/${encodeURIComponent(line.bracket)}/${what}`;

  const close = (line: OrderLine) => {
    const what = line.closes;
    if (what === null) return;
    const run = () => void send(line, async () => take(await omsRequest<BracketRow>(oms, 'POST', pathOf(line, what))));
    const where = real(line) ? `, on ${line.venue}, a real account` : '';
    if (what === 'cancel' && where === '') return run();
    setAsked({
      question:
        what === 'cancel'
          ? { title: 'Cancel the order?', text: `This cancels your ${line.name.toLowerCase()} of ${qtyText(line.qty)} ${line.symbol}${where}.`, action: 'Cancel the order', ends: true }
          : { title: 'Close the position?', text: `This ${line.side === 'BUY' ? 'sells' : 'buys back'} your ${line.name.toLowerCase()} of ${qtyText(line.qty)} ${line.symbol} at the market${where}. It also cancels the stop and targets.`, action: 'Close position', ends: true },
      run,
      drop: () => undefined,
    });
  };

  const reverse = (line: OrderLine) => {
    if (line.part !== 'position') return;
    const long = line.side === 'BUY';
    const run = () =>
      void send(line, async () => {
        const { closed, opened } = await omsRequest<{ closed: BracketRow; opened: BracketRow }>(oms, 'POST', pathOf(line, 'reverse'));
        take(closed);
        take(opened);
        say.current(placedText(opened));
      });
    setAsked({
      question: {
        title: 'Turn the position around?',
        text: `This closes your ${line.name.toLowerCase()} of ${qtyText(line.qty)} ${line.symbol} at the market${real(line) ? ` on ${line.venue}, a real account,` : ''} and opens a ${long ? 'short' : 'long'} of the same size. The new position gets a stop and targets at the same distances.`,
        action: 'Turn it around',
        ends: true,
      },
      run,
      drop: () => undefined,
    });
  };

  const dropQuestion = () => {
    asked?.drop();
    setAsked(null);
  };

  const qtyOf = useCallback((symbol: string, price: number | null) => quantities[symbol] ?? defaultQty(price), [quantities]);
  const setQty = useCallback((symbol: string, text: string) => setQuantities((all) => withQty(all, symbol, text)), []);
  useEffect(() => saveQuantities(quantities), [quantities]);

  const underway = useRef(false);
  const place = async (symbol: string, side: Side, text: string, price: number | null) => {
    const qty = readQty(text);
    if (qty === null || underway.current || isReal(venue)) return;
    underway.current = true;
    setPlacing(true);
    try {
      const at = price ?? (await omsRequest<{ mid_price: number }>(oms, 'POST', '/v1/preview', { venue, account_id: account, symbol, side, qty })).mid_price;
      const { target, stop } = defaultExits(side, at);
      const row = await omsRequest<BracketRow>(oms, 'POST', '/v1/brackets', {
        ...{ account_id: account, venue, symbol, side, entry_type: 'MARKET', entry_price: at, qty },
        ...{ take_profit_legs: [{ target_price: target, qty_fraction: 1 }], stop_loss_leg: { stop_price: stop } },
      });
      take(row);
      // The stream may have told of the fill already.
      say.current(placedText(known.current.find((r) => r.order.order_id === row.order.order_id) ?? row));
    } catch (e) {
      say.current(`The ${side === 'BUY' ? 'buy' : 'sell'} order was not placed: ${message(e)}`);
    }
    underway.current = false;
    setPlacing(false);
  };

  const answer = (given: OrderAnswer) => {
    if (asked === null) return;
    setAsked(null);
    if (given === 'no') asked.drop();
    else asked.run(given);
  };

  const accountPath = `/v1/accounts/${encodeURIComponent(account)}`;
  const setLimits = async (dailyLoss: number | null, largestOrder: number | null) => {
    try {
      takeSafeguards(await omsRequest<SafeguardsRow>(oms, 'PUT', `${accountPath}/safeguards`, { daily_loss_limit: dailyLoss, max_order_value: largestOrder }));
      return null;
    } catch (e) {
      return message(e);
    }
  };
  const halt = async (what: 'stop' | 'resume', body?: { close_positions: boolean }) => {
    setStopping(true);
    try {
      takeSafeguards(await omsRequest<SafeguardsRow>(oms, 'POST', `${accountPath}/${what}`, body));
    } catch (e) {
      say.current(`Trading was not ${what === 'stop' ? 'stopped' : 'resumed'}: ${message(e)}`);
    }
    setStopping(false);
    void refresh();
  };
  const stopTrading = () => {
    const venuesInUse = [...new Set(known.current.filter((b) => !b.terminal).map((b) => b.order.venue))];
    setAsked({ question: stopQuestion(account, known.current, venuesInUse.filter(isReal)), run: (given) => void halt('stop', { close_positions: given === 'yes' }), drop: () => undefined });
  };
  const closeAll = () => setAsked({ question: closeAllQuestion(known.current), run: () => void halt('stop', { close_positions: true }), drop: () => undefined });

  return {
    ...{ account, setAccount, venue, setVenue, ready, connected: ready && status === 'connected' && error === null, simulated: !isReal(venue) },
    ...{ dropQuestion, qtyOf, setQty, place: (...order) => void place(...order), placing },
    ...{ loaded, brackets, positions, fills, lines, busy, error, refresh, move, close, reverse, question: asked?.question ?? null, answer },
    ...{ safeguards, setLimits, stopTrading, closeAll, resumeTrading: () => void halt('resume'), stopping },
  };
}
