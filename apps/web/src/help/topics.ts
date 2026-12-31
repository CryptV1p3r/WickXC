/**
 * What the help page says: one short answer for each thing people do here, in the order they need
 * it. Names of buttons and menus stand here as they are written on screen, so a control that gets
 * another name needs its line changed too.
 * A word between backticks is a key, a command or something to type.
 */

import type { DockId } from '../shell/BottomBar.tsx';
import type { PageModule } from '../shell/pages.ts';
import type { ModuleId } from '../shell/RightDock.tsx';
import { START_COMMAND, TOKEN_COMMAND } from '../tour/steps.ts';

/** What the button of an answer opens. */
export type HelpAction = { page: PageModule } | { panel: ModuleId } | { dock: DockId } | 'tour' | 'symbol' | 'live' | 'indicators' | 'alert' | 'chart-settings' | 'account';

export interface Topic {
  id: string;
  title: string;
  text: string;
  /** The same for a phone, where the controls are elsewhere. */
  phone?: string;
  /** A line for the terminal, with a button that copies it. */
  command?: string;
  action?: { label: string; run: HelpAction };
  /** What people call it, for the search. */
  words: string;
}

export interface TopicGroup {
  id: string;
  title: string;
  topics: readonly Topic[];
}

export const HELP: readonly TopicGroup[] = [
  {
    id: 'start',
    title: 'Start here',
    topics: [
      {
        id: 'market',
        title: 'Chart a market',
        text: 'Press the symbol in the toolbar, or type its first letter on the chart. You find each spot pair of Binance and each perp of Hyperliquid. Search for ES, NQ or S&P to get perps that follow the US stock indexes.',
        phone: 'Tap the symbol under the chart and search. You find each spot pair of Binance and each perp of Hyperliquid. Swipe along the symbol to go to the next one on your watchlist.',
        action: { label: 'Search symbols', run: 'symbol' },
        words: 'symbol ticker coin pair bitcoin btc stock index sp500 nasdaq search open',
      },
      {
        id: 'live',
        title: 'Live prices',
        text: 'The Live button at the right of the toolbar starts and stops the stream. It needs no account. WickXC saves the bars it receives in this browser, so you can open them later without internet.',
        phone: 'Switch on Live prices under Tools. It needs no account. WickXC saves the bars it receives on this phone, so you can open them later without internet.',
        action: { label: 'Turn on Live', run: 'live' },
        words: 'stream realtime real time binance hyperliquid free data feed',
      },
      {
        id: 'files',
        title: 'Your own bars',
        text: 'Open the ⋯ menu to load bars from a JSON, CSV, Parquet or Arrow file, or to export the series on the chart.',
        phone: 'Tools, Data and files loads bars from a JSON, CSV, Parquet or Arrow file and exports the series on the chart.',
        words: 'import export file csv parquet arrow json download upload data history',
      },
      {
        id: 'tabs',
        title: 'Find a tool',
        text: 'Press + beside the tabs for your saved layouts and all tools. The icons on the right edge open a tool beside the chart instead. `Ctrl+K` runs any command by its name.',
        phone: 'The three dots under the chart open all tools. The X on the chart leads to your watchlist, the heatmaps and your alerts.',
        words: 'tabs new tab panel rail menu navigate where command palette',
      },
    ],
  },
  {
    id: 'charts',
    title: 'Charts',
    topics: [
      {
        id: 'intervals',
        title: 'Interval and chart type',
        text: 'The arrow beside the interval lists all of them, from one second to twelve months. A green dot marks the ones that stream. Type a digit on the chart to switch faster. The candle button next to it changes the chart type, up to Renko and Kagi.',
        phone: 'Tap the interval beside the symbol, and hold one to make it a favorite. You find the chart type under Tools.',
        words: 'timeframe minutes hours days weeks candles bars line renko kagi heikin ashi',
      },
      {
        id: 'indicators',
        title: 'Indicators',
        text: 'Press Indicators, or `/`, and pick as many as you like. Point at an indicator’s name on the chart to change its settings, hide it or remove it.',
        phone: 'Tools, Indicators has them all, and you can add as many as you like. Tap an indicator’s name on the chart to change its settings, hide it or remove it.',
        action: { label: 'Open indicators', run: 'indicators' },
        words: 'ema sma rsi macd bollinger vwap moving average study add remove',
      },
      {
        id: 'scripts',
        title: 'Your own indicators',
        text: 'Write one in the Pine language, paste one, or start from an example. `Ctrl+S` saves it and draws it. The editor underlines mistakes and says what to do about them.',
        phone: 'Write one in the Pine language, paste one, or start from an example. Add to chart saves it and draws it. The editor underlines mistakes and says what to do about them.',
        action: { label: 'Open the editor', run: { page: 'scripts' } },
        words: 'pine script code custom write paste editor',
      },
      {
        id: 'drawings',
        title: 'Drawings',
        text: 'Pick a tool on the left edge and click its points on the chart. Click a drawing to select it, drag a point to change it, and right-click it for everything else. You see it on each chart of the same symbol.',
        phone: 'Tap the pencil and pick a tool. Drag anywhere to aim, then tap to set the point, so your finger never covers it. Hold a drawing for its menu.',
        words: 'trend line fibonacci rectangle draw tools brush text',
      },
      {
        id: 'layouts',
        title: 'Several charts at once',
        text: 'The layout button in the toolbar splits the screen into up to 16 charts. The ⋯ menu decides what they share: symbol, interval, crosshair, dates, drawings. `Ctrl+S` saves the layout under a name.',
        phone: 'Tools, Split screen shows up to 16 charts and decides what they share. Save layout keeps them under a name.',
        words: 'split screen grid sync multi save workspace',
      },
      {
        id: 'look',
        title: 'Colors, grid and labels',
        text: 'Right-click a chart and choose Chart settings. You see each change at once. Template at the bottom of that window keeps a look under a name.',
        phone: 'Tools, Chart settings changes how your charts look. Template at the bottom of that window keeps a look under a name.',
        action: { label: 'Open chart settings', run: 'chart-settings' },
        words: 'theme light dark background candle color style template appearance',
      },
      {
        id: 'replay',
        title: 'Replay the past',
        text: 'Click the bar you want to start after, then play or step through what came next. Paper orders fill on the replayed prices.',
        phone: 'Tap the bar you want to start after, then play or step through what came next. Paper orders fill on the replayed prices.',
        action: { label: 'Open replay', run: { dock: 'replay' } },
        words: 'bar replay practice simulate history back',
      },
    ],
  },
  {
    id: 'trading',
    title: 'Trading',
    topics: [
      {
        id: 'sign-in',
        title: 'Sign in to the order server',
        text: 'Your orders live on a server of their own, the OMS (order management system). `scripts/start.sh` starts it with the app. Press Connect OMS at the top right and paste the token that this command prints. WickXC does not store the token, so you paste it again after a reload.',
        phone: 'Your orders live on a server of their own, the OMS (order management system), on your computer. Run this command there and paste the token it prints under Tools, Order server. WickXC does not store the token, so you paste it again after a reload.',
        command: TOKEN_COMMAND,
        action: { label: 'Sign in', run: 'account' },
        words: 'oms token connect login log password account paper',
      },
      {
        id: 'paper',
        title: 'Place a paper trade',
        text: 'Sell and Buy at the top left of the chart send an order at the live price, with play money. It comes with a stop 0.5% away and a target 1% away. Out of the box the paper account trades BTC, ETH and SOL against USDT.',
        phone: 'The two arrows under the chart open the order ticket. Tap ±1% to fill in a target and a stop, then Buy or Sell. You trade play money. Out of the box the paper account trades BTC, ETH and SOL against USDT.',
        action: { label: 'Open the ticket', run: { dock: 'trade' } },
        words: 'buy sell order market limit stop demo play money simulate bracket quantity',
      },
      {
        id: 'orders',
        title: 'Change or close an order',
        text: 'Drag the label of an entry, a stop or a target to a new price. The X on a label cancels the order or closes the position, and its two arrows turn a position around. Right-click a price to place an order there.',
        phone: 'Drag the label of an entry, a stop or a target to a new price. The X on a label cancels the order or closes the position.',
        words: 'move cancel close position flatten reverse take profit stop loss drag',
      },
      {
        id: 'limits',
        title: 'Loss limit and stop button',
        text: 'Set a daily loss limit and a largest order at the top of the Trade panel. Stop trading cancels your orders, closes your positions and refuses new ones until you press Resume trading. The order server keeps to this with the app closed.',
        action: { label: 'Open the ticket', run: { dock: 'trade' } },
        words: 'risk daily max maximum emergency halt safeguard resume',
      },
      {
        id: 'real',
        title: 'Real accounts',
        text: 'WickXC starts with paper trading only. The README of the order server explains how to add Hyperliquid, dYdX, Interactive Brokers, Tradovate and other exchanges. A strategy has to pass six checks before it can trade a real account.',
        words: 'live broker exchange key ibkr tradovate hyperliquid dydx binance ccxt real money graduation',
      },
    ],
  },
  {
    id: 'alerts',
    title: 'Alerts',
    topics: [
      {
        id: 'price-alerts',
        title: 'Price alerts',
        text: '`Alt+A` sets one at the pointer: a level, a channel or a move in percent. Right-click an indicator or a drawing to be told when the price reaches it. Keep WickXC open in the browser, or these alerts stay silent.',
        phone: 'Hold the chart until the crosshair shows and tap the plus. An alert can watch a level, a channel or a move in percent. Keep WickXC open, or these alerts stay silent.',
        action: { label: 'New alert', run: 'alert' },
        words: 'notify notification sound level cross bell ring',
      },
      {
        id: 'smart-alerts',
        title: 'Alerts with the app closed',
        text: 'Write the rule in English, such as “alert me if BTC reclaims 68k with volume > 2x 20-bar average”. The order server watches it, and can place a paper trade when it fires.',
        action: { label: 'Open alerts', run: { page: 'alerts' } },
        words: 'smart alert webhook push english rule server condition',
      },
    ],
  },
  {
    id: 'research',
    title: 'Research',
    topics: [
      {
        id: 'tester',
        title: 'Test a strategy',
        text: 'Write it as JSON, TypeScript or Python and run it on the bars of your chart. You get each trade, the drawdowns and the results by month. Six checks then look for luck and overfitting.',
        action: { label: 'Open the Strategy Tester', run: { dock: 'tester' } },
        words: 'backtest strategy python typescript overfitting walk forward monte carlo sharpe',
      },
      {
        id: 'agent',
        title: 'From an idea to a backtest',
        text: 'Describe a pattern in a sentence. WickXC finds it in your bars, writes the strategy, tests it and signs the report, so others can verify it.',
        action: { label: 'Open chart to backtest', run: { dock: 'agent' } },
        words: 'agent pattern certificate chart to backtest engulfing prompt',
      },
      {
        id: 'screener',
        title: 'Screener',
        text: 'Ask in English for what you look for, such as an RSI below 30 with a volume spike. The screener goes through the bars saved in this browser.',
        action: { label: 'Open the screener', run: { page: 'screener' } },
        words: 'scan filter find oversold volume spike',
      },
      {
        id: 'heatmap',
        title: 'Heatmaps',
        text: 'See the S&P 500, the Nasdaq 100, crypto, ETFs or an exchange on one map. Click a tile for its figures and double-click it for its chart.',
        phone: 'See the S&P 500, the Nasdaq 100, crypto, ETFs or an exchange on one map. Tap a tile for its figures and its chart.',
        action: { label: 'Open the heatmap', run: { page: 'heatmap' } },
        words: 'stocks sectors treemap market cap winners losers',
      },
      {
        id: 'calendar',
        title: 'Economic calendar',
        text: 'The week’s releases from the US, the euro area, the UK and Canada, with the last figures and a countdown. Show on charts marks them on your charts.',
        action: { label: 'Open the calendar', run: { page: 'calendar' } },
        words: 'macro cpi inflation jobs fomc fed ecb interest rates news events',
      },
      {
        id: 'fundamentals',
        title: 'Company figures',
        text: 'Income, balance sheet and cash flow of US-listed companies, from the reports they file with the SEC. Search by name or ticker.',
        action: { label: 'Open fundamentals', run: { page: 'fundamentals' } },
        words: 'earnings revenue pe ratio balance sheet stock company sec filings',
      },
      {
        id: 'book',
        title: 'Order book and order flow',
        text: 'The order book shows the bids and asks of the live market. Order flow adds the footprint, the volume delta and a price ladder.',
        action: { label: 'Open the order book', run: { panel: 'book' } },
        words: 'depth dom ladder footprint cvd bids asks level 2 tape',
      },
      {
        id: 'risk',
        title: 'Portfolio risk',
        text: 'See what a bad day could cost you and how your holdings would do in 2008 or March 2020. It uses your positions on the order server, or holdings you type in.',
        action: { label: 'Open the risk cockpit', run: { page: 'risk' } },
        words: 'var value at risk stress correlation beta portfolio crash',
      },
    ],
  },
  {
    id: 'anywhere',
    title: 'Phone, offline and your data',
    topics: [
      {
        id: 'phone',
        title: 'Use it on a phone',
        text: 'Connect an Android phone by USB and turn on USB debugging. Open `chrome://inspect/#devices` in Chrome on the computer, press Port forwarding and add the ports `4173` and `8710`. Then open `localhost:4173` in Chrome on the phone and install it from the browser’s menu.',
        phone: 'You are using it. Install it from the menu of your browser to open it without the computer.',
        words: 'android iphone mobile install usb port forwarding',
      },
      {
        id: 'offline',
        title: 'Without internet',
        text: 'Your browser keeps a copy of WickXC. Charts, drawings, indicators and backtests go on with the bars you saved. Paper orders you queue there go out when the order server is back.',
        action: { label: 'Open offline and sync', run: { page: 'workspace' } },
        words: 'offline sync install cache queue plane',
      },
      {
        id: 'data',
        title: 'Where your data is',
        text: 'WickXC keeps bars, drawings, layouts and settings in this browser. Clear the browser’s data for this page and you lose them, so export the bars you want to keep. While you are signed in, the order server keeps your drawings and layouts too.',
        words: 'privacy storage saved backup delete clear cookies browser',
      },
      {
        id: 'together',
        title: 'Work with others',
        text: 'In a Multiplayer room, people who sign in to the same order server draw on one chart, leave comments at a price and talk. The Social ledger keeps published calls that nobody can edit later.',
        action: { label: 'Open Multiplayer', run: { page: 'collab' } },
        words: 'share room friends voice comments social ledger signals marketplace copy',
      },
    ],
  },
  {
    id: 'trouble',
    title: 'When something goes wrong',
    topics: [
      {
        id: 'server',
        title: 'The music player is gone, or the order server is offline',
        text: 'After you restart your computer, the browser opens its own copy of WickXC while the server still is off. Run this command in the folder of WickXC, leave that window open and reload the page.',
        phone: 'The server on your computer is off. Run this command there in the folder of WickXC, leave that window open and reload the page.',
        command: START_COMMAND,
        words: 'missing oms unreachable not running restart reboot wsl terminal spotify calendar empty',
      },
      {
        id: 'refused',
        title: 'The order server refuses an order',
        text: 'Read the message at the bottom right first. Often the paper account does not trade that market: it starts with BTC, ETH and SOL against USDT, and you add others in `~/.quantterminal/oms.toml`. Your loss limit, your largest order or Stop trading can also be the reason.',
        phone: 'Read the message first. Often the paper account does not trade that market: it starts with BTC, ETH and SOL against USDT, and you add others in `~/.quantterminal/oms.toml` on the computer. Your loss limit, your largest order or Stop trading can also be the reason.',
        words: 'rejected error unknown instrument fail not filled',
      },
      {
        id: 'reconnecting',
        title: 'Live says Reconnecting or Offline',
        text: 'WickXC connects again by itself and loads the bars you missed. If it stays offline, your network, a VPN or your country may block that exchange. Try a market of the other one.',
        words: 'no data connection blocked vpn firewall stuck loading',
      },
      {
        id: 'memory',
        title: 'Bars are gone after a reload',
        text: 'One tab at a time can save bars. A second tab keeps them in memory, and the ⋯ menu says “not saved” there. Close the other tabs of WickXC and reload.',
        phone: 'One tab at a time can save bars. A second tab keeps them in memory, and Tools, Data and files says “not saved” there. Close the other tabs of WickXC and reload.',
        words: 'lost saved lake memory second tab private window',
      },
      {
        id: 'update',
        title: 'An update does not show',
        text: 'Press `Ctrl+Shift+R` to load the page without the browser’s copy.',
        phone: 'Reload the page twice. The first time fetches the new version, the second time shows it.',
        words: 'old version cache refresh new',
      },
      {
        id: 'stopped',
        title: 'A panel says it stopped working',
        text: 'Your charts, orders and alerts go on without it. Press Open again. If it breaks a second time, reload the page.',
        words: 'crash broken bug error blank empty',
      },
    ],
  },
];

const wordsOf = (query: string): string[] => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Whether every word of `query` stands somewhere in `text`. */
export const mentions = (text: string, query: string): boolean => {
  const all = text.toLowerCase();
  return wordsOf(query).every((w) => all.includes(w));
};

/** What a topic says on this device. */
export const textOf = (topic: Topic, phone: boolean): string => (phone ? (topic.phone ?? topic.text) : topic.text);

/** The answers that mention `query`, in their groups; those with it in the title come first in a group. */
export function findTopics(query: string, phone: boolean): readonly TopicGroup[] {
  if (wordsOf(query).length === 0) return HELP;
  return HELP.flatMap((group) => {
    const found = group.topics.filter((t) => mentions(`${group.title} ${t.title} ${textOf(t, phone)} ${t.words}`, query));
    const titled = found.filter((t) => mentions(t.title, query));
    return found.length === 0 ? [] : [{ ...group, topics: [...titled, ...found.filter((t) => !titled.includes(t))] }];
  });
}
