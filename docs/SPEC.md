# **WickXC — Product Specification**

# **1\. Executive Vision & Strategic Thesis**

Traditional cloud charting platforms, most notably TradingView, dominate retail and semi-professional financial visualization. However, they impose severe structural handicaps on active, systematic, and crypto/multi-asset traders:

* **Cloud Lock-in & Data Hostage:** Historical tick and OHLCV data cannot be bulk-exported, audited offline, or plugged into local quantitative research stacks. Users are restricted to proprietary scripting runtimes (e.g., Pine Script) capped at strict memory, execution timeout, and plot/label limits (such as the 500-label drawing constraint).  
* **Execution Latency & Missing Native Brackets:** Charting is strictly bifurcated from low-latency execution. Broker integrations act as clumsy iframe/REST relays without client-side deterministic state machines. Complex contingent orders (multi-leg OCO/OTO brackets, trailing stops with dynamic activation, break-even ratchets) fail to execute natively if the browser tab disconnects or the broker lacks native bracket endpoints.  
* **Passive AI Chat as an Afterthought:** Incumbent platforms bolt on LLMs as superficial conversational sidebars that generate isolated code snippets. They lack an autonomous, agentic execution pipeline capable of reading chart context, identifying setups, compiling execution logic, running institutional-grade backtests, and managing live risk state.  
* **Paywalled Order Flow & Siloed Tools:** Microstructure data—bid/ask footprint charts, Cumulative Volume Delta (CVD), Depth of Market (DOM) ladders, and tick-level volume profiles—are locked behind tiered monthly paywalls, while remaining crippled by client-side browser aggregation throttles.  
* **Accountability-Free Social Ecosystems:** Social trading feeds are saturated with unverified hindsight calls, edited charts, and deleted losing trade posts, devoid of cryptographic verification or link-backs to actual executions and verified track records.

**WickXC** solves these structural failures. It is a source-available, local-first, offline-capable, execution-native, AI-orchestrated trading workstation and quantitative research operating system. WickXC achieves complete 1:1 functional parity with TradingView's charting UX (up to 16 synchronized charts, 59+ built-in technical indicators, drawing suites, tick-level bar replay, alert webhooks, market heatmaps, seasonals, company financials, and macro economic calendars) while augmenting the trader with an institutional quant validation suite and 15 structural differentiators engineered for the modern quantitative and multi-asset landscape.

---

# **2\. System Architecture & 2026 Production Tech Stack**

WickXC employs a high-throughput, memory-safe, local-first architecture built across Rust, TypeScript, WebAssembly, and Python.

| Architectural Layer | Technologies & Libraries | Operational Responsibilities |
| :---- | :---- | :---- |
| **Charting & Rendering Layer** | [TradingView Lightweight Charts v5.3.0](https://github.com/tradingview/lightweight-charts/releases), `@tradingview/lwc-toolkit` v1.1.0, official LWC plugins (`session-highlighting`, `heatmap-series`, `user-price-lines`), HTML5 Canvas 2D, WebGL2 | High-performance hardware-accelerated time-series rendering; 1-to-16 split-pane workspaces; custom canvas overlays for Footprint/Order Flow, DOM ladders, CVD, and multiplayer cursors at 60+ FPS. |
| **Shared Computation Engine** | Rust (`wasm-bindgen`, `rayon`, `ndarray`, `polars-core`), compiled to WebAssembly (browser/mobile) and native bindings via PyO3 & napi-rs | Unified core for technical indicators, vectorized/event-driven backtesting, order book reconstruction, portfolio VaR/CVaR, and Monte Carlo resampling running identically in UI and CLI. |
| **Columnar Data & Storage** | DuckDB, DuckDB-WASM, Apache Parquet, Origin Private File System (OPFS), IndexedDB, SQLite (state cache) | Local-first analytical data lake; microsecond-latency SQL queries over multi-gigabyte tick and bar histories; zero label limits; zero external database dependencies for local operation. |
| **Execution & OMS** | Python (FastAPI, asyncio) \+ TypeScript daemon, SQLite/PostgreSQL WAL state machine, CCXT Pro, Tradovate API, IBKR TWS API | Server-side deterministic OCO/OTO bracket state engine surviving client disconnection; unified normalized CEX/broker execution adapter; slippage tracking and order routing. |
| **DEX On-Chain Layer** | [Hyperliquid Python SDK](https://github.com/hyperliquid-dex/hyperliquid-python-sdk), `nktkas/hyperliquid` TS SDK, WalletConnect v2, EIP-712 session agent keys, ethers.js / viem | Non-custodial DEX execution; ephemeral delegated session keys signed once; sub-second on-chain perp/spot placement, cancel-all safety triggers, and automated vault reconciliation. |
| **Real-Time Multiplayer** | Yjs, y-webrtc, y-websocket, libp2p, WebRTC DataChannels | Conflict-free Replicated Data Types (CRDTs) for collaborative chart drawing, shared crosshairs, cursor presence, time/price-anchored annotations, and P2P voice huddles. |
| **Agentic Orchestration** | Claude Code CLI, Model Context Protocol (MCP), Anthropic Claude SDK, LangGraph / custom tool loop | Agentic chart-to-backtest pipeline; direct terminal access to DuckDB, strategy compiler, execution OMS, and quant validation engine via standardized MCP servers. |

```
               +-------------------------------------------------------------+
               |                User Interface (Tauri / Web)                 |
               |  TradingView Lightweight Charts v5.3.0 + WebGL / Canvas2D   |
               |  (1-16 Synced Charts | Footprint | DOM | Yjs Multiplayer)   |
               +------------------------------+------------------------------+
                                              |
                     +------------------------+------------------------+
                     |                                                 |
                     v                                                 v
+--------------------------------------------+   +--------------------------------------------+
|         Rust Core Engine (WASM)            |   |     Agentic Orchestration (Claude Code)    |
| - 59+ Indicators (Zero per-chart cap)      |   | - MCP Data Lake & Backtest Bridge          |
| - Vectorized & Event-Driven Backtesting    |   | - Autonomous Chart-to-Backtest Pipeline    |
| - 6 Hedge-Fund Quant Validation Checks     |   | - Natural Language Screener & Alert AST    |
| - Monte Carlo & Sensitivity Surfaces       |   | - Automated Strategy Refactoring           |
+---------------------+----------------------+   +---------------------+----------------------+
                      |                                                |
                      +-----------------------+------------------------+
                                              |
                                              v
+---------------------------------------------------------------------------------------------+
|                           Unified Columnar Storage (Local-First)                            |
|             DuckDB / DuckDB-WASM  +  Apache Parquet (OPFS / Disk)  +  SQLite WAL            |
|             (Normalized Bars | Normalized Ticks | Strategy Cache | Signal Ledger)           |
+---------------------------------------------+-----------------------------------------------+
                                              |
                                              v
+---------------------------------------------------------------------------------------------+
|                        Unified Execution Engine & OMS Daemon                                |
|        (Server-Side OCO/OTO State Machine | Disconnect-Safe Brackets | Slippage Guard)      |
+----------------------+----------------------+-----------------------+-----------------------+
                       |                      |                       |
                       v                      v                       v
               +---------------+      +---------------+       +---------------+
               |   CEX Layer   |      | Futures/Trad  |       |   DEX Layer   |
               | (CCXT Pro WS) |      | (IBKR / TV)   |       | (Hyperliquid) |
               +---------------+      +---------------+       +---------------+
```

---

# **3\. Unified Normalized Data Schema**

The entire platform is anchored on five foundational primitives defined across TypeScript, DuckDB SQL, and Parquet.

## **1\. NormalizedBar**

```
export interface NormalizedBar {
  symbol: string;
  venue: string;
  asset_class: 'CRYPTO' | 'EQUITY' | 'FX' | 'FUTURES' | 'OPTIONS';
  timeframe: string; // '1s' | '1m' | '5m' | '1h' | '1d'
  ts_open: number;   // Epoch milliseconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quote_volume: number;
  trades_count: number;
  funding_rate?: number;
  open_interest?: number;
}
```

```
CREATE TABLE IF NOT EXISTS normalized_bars (
    symbol VARCHAR NOT NULL,
    venue VARCHAR NOT NULL,
    asset_class VARCHAR NOT NULL,
    timeframe VARCHAR NOT NULL,
    ts_open TIMESTAMP NOT NULL,
    open DOUBLE NOT NULL,
    high DOUBLE NOT NULL,
    low DOUBLE NOT NULL,
    close DOUBLE NOT NULL,
    volume DOUBLE NOT NULL,
    quote_volume DOUBLE NOT NULL,
    trades_count BIGINT NOT NULL,
    funding_rate DOUBLE,
    open_interest DOUBLE,
    PRIMARY KEY (symbol, venue, timeframe, ts_open)
);
```

## **2\. NormalizedTick**

```
export interface NormalizedTick {
  symbol: string;
  venue: string;
  ts_ns: bigint;    // Epoch nanoseconds
  price: number;
  size: number;
  aggressor_side: 'BUY' | 'SELL';
  trade_id: string;
  level2_delta?: {
    bid_depth_change: number;
    ask_depth_change: number;
  };
}
```

## **3\. BracketOrder**

```
export interface BracketOrder {
  order_id: string;
  parent_id?: string;
  oco_group_id: string;
  account_id: string;
  venue: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  entry_type: 'MARKET' | 'LIMIT' | 'STOP_LIMIT';
  entry_price: number;
  qty: number;
  take_profit_legs: Array<{
    leg_id: string;
    target_price: number;
    qty_fraction: number;
    status: 'PENDING' | 'TRIGGERED' | 'FILLED' | 'CANCELLED';
  }>;
  stop_loss_leg: {
    stop_price: number;
    trigger_type: 'MARKET' | 'LIMIT';
    trailing_config?: {
      trail_type: 'PERCENT' | 'ABSOLUTE';
      trail_value: number;
      activation_price?: number;
    };
    status: 'PENDING' | 'TRIGGERED' | 'FILLED' | 'CANCELLED';
  };
  state_machine_status: 'IDLE' | 'ENTRY_SUBMITTED' | 'ENTRY_FILLED' | 'BRACKETS_ACTIVE' | 'CLOSED' | 'REJECTED';
  gas_estimate?: number;
  created_at: number;
}
```

## **4\. PortfolioPosition**

```
export interface PortfolioPosition {
  position_id: string;
  account_id: string;
  venue: string;
  asset_class: string;
  symbol: string;
  net_qty: number;
  avg_entry: number;
  mark_price: number;
  unrealized_pnl: number;
  realized_pnl: number;
  margin_used: number;
  delta_exposure: number;
  beta_benchmark: number;
}
```

## **5\. VerifiedSignal**

```
export interface VerifiedSignal {
  signal_id: string;
  author_id: string;
  strategy_hash: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entry_ts: number;
  entry_price: number;
  stop_price: number;
  target_price: number;
  linked_execution_id?: string;
  resolution_ts?: number;
  realized_r_multiple?: number;
  sharpe_contribution?: number;
  reputation_score: number;
}
```

---

# **4\. Complete Feature Specifications**

## **Part A: Full TradingView Core Parity & Institutional Quant Validation Suite**

### **1\. Multi-Chart Workspace**

* **Layout Matrix:** Dynamic grid engine supporting 1, 2 (vertical/horizontal), 3, 4 (quad), 6, 8, 9, 12, and 16 synchronized or decoupled chart panes.  
* **Synchronization Modes:** Granular synchronization toggles for Crosshair, Symbol, Timeframe, Date Range, and Drawings.  
* **Command Palette (Cmd/Ctrl+K):** Instant fuzzy-search overlay for switching symbols, applying indicator templates, changing layouts, executing bracket presets, and launching backtest runs.

### **2\. Uncapped Indicator & Script Runtime**

* **Indicator Library:** 59+ built-in technical indicators compiled in Rust WASM (RSI, MACD, Bollinger Bands, Supertrend, Ichimoku, EMA/SMA cross, ATR, Keltner Channels, Donchian, Parabolic SAR, Hull MA, Volume Profile, CVD, Chaikin Money Flow, etc.).  
* **Zero Per-Chart Capping:** Unlike TradingView's tier-restricted indicator limits (2 to 25), WickXC allows unlimited simultaneous indicators per chart, powered by SIMD-accelerated WebAssembly.  
* **Hybrid Code Editor:** Integrated Monaco editor supporting Python, TypeScript, and JSON strategy definitions with live hot-reloading and syntax diagnostics.

### **3\. Market Auxiliary Engines**

* **Bar Replay Engine:** Deterministic historical replay supporting tick-by-tick and OHLCV stepping, variable playback speeds (0.1x to 100x), step-forward/step-backward, and instant paper execution simulation during historical playback.  
* **Heatmap & Seasonals:** S\&P 500 / Crypto market cap treemaps with live sector aggregation; multi-year monthly/weekly seasonal return matrices highlighting probabilistic anomalies.  
* **Fundamentals & Macro Calendar:** Global company fundamentals (P/E, EV/EBITDA, Free Cash Flow, Debt/Equity) and live macroeconomic event calendar plotted as interactive vertical milestones directly on price charts.

### **4\. The 6 Institutional Quant Validation Checks (Mandatory Live Gate)**

Before any strategy is permitted to graduate to live execution, it must clear six rigorous statistical hurdles executed by the Rust computation core:

* **Walk-Forward Analysis (WFA):** Evaluates parameter stability over rolling in-sample (optimization) and out-of-sample (validation) windows. Strategies must maintain a Walk-Forward Efficiency (WFE \= Out-of-Sample Sharpe / In-Sample Sharpe) greater than 0.60.  
* **Probability of Backtest Overfitting (PBO):** Implements Combinatorially Symmetric Cross-Validation (CSCV) across N partitions of historical returns. Computes the exact probability that the selected optimal parameter set is the result of data snooping. Must produce a PBO \< 0.25.  
* **Deflated Sharpe Ratio (DSR):** Computes the adjusted Sharpe ratio correcting for selection bias under multiple testing, non-normal return distributions (skewness and kurtosis), and sample track length. Must clear a DSR \> 1.0 (p-value \< 0.05).  
* **Cost & Slippage Stress Testing:** Re-simulates execution equity across 1x, 2x, and 3x baseline fee models, spread expansion shocks, and simulated execution latency delays (100ms to 2000ms partial fill models).  
* **Nearby Parameter Sensitivity Surface:** Perturbs primary strategy parameters across a \+/-10% and \+/-20% matrix. Detects fragile "needle in a haystack" overfitting versus broad, robust parameter plateaus. Strategies exhibiting cliff-edge performance drops (\>40% drop across immediate neighbors) are rejected.  
* **Monte Carlo Trade Resampling:** Executes 10,000 bootstrap and reshuffled trade sequences to construct empirical distribution curves for Maximum Drawdown (MDD) at 95th and 99th percentiles, as well as calculating the absolute Probability of Ruin under Kelly and fixed-fractional position sizing.

---

## **Part B: All 15 Structural Differentiators Over TradingView**

### **1\. Agentic "Chart-to-Backtest" Mode**

An autonomous, multi-step agent pipeline running through Claude Code and local tool calls:

* *Step 1 (Context Extraction):* Reads the currently viewed chart symbol, timeframe, indicators, and visible viewport timestamps.  
* *Step 2 (Pattern & Hypothesis Generation):* Detects structural market regimes (trend, mean-reversion, volatility breakout) and proposes a formalized quantitative hypothesis.  
* *Step 3 (Compilation):* Compiles the hypothesis into an executable, typed Rust/Python strategy artifact conforming to the `StrategyEngine` interface.  
* *Step 4 (Deterministic Backtest):* Executes the backtest over the local DuckDB Parquet data lake using vectorized and event-driven passes.  
* *Step 5 (6-Gate Validation):* Automatically subjects the output to the 6 Hedge-Fund Quant Validation Checks.  
* *Step 6 (Artifact Delivery):* Emits a comprehensive diagnostics packet including interactive equity curves, drawdowns, parameter heatmaps, and a signed validation certificate directly in the terminal and workspace.

### **2\. Native Server-Side Bracket Orders (OCO/OTO) Across Every Connected Broker**

* **Client-Independent Persistence:** The local execution daemon and server OMS maintain an autonomous state machine. Once an entry order fills, Take-Profit (TP) and Stop-Loss (SL) legs are generated instantaneously as atomic One-Cancels-the-Other (OCO) orders.  
* **Universal Broker Emulation:** For brokers and exchanges lacking native bracket support (e.g., standard crypto spot REST APIs, raw DEX interactions), the OMS synthesizes server-side trigger loops with microsecond clock synchronization, automatically cancelling contralateral orders the millisecond a fill event is confirmed.  
* **Dynamic Trailing & Breakeven:** Native support for multi-step profit taking (e.g., 50% at 2R, 50% at 4R) with automatic stop-to-breakeven adjustments and volatility-anchored trailing (ATR-based).

### **3\. Native Order Flow / Footprint Suite Without Paywalls or Label Caps**

* **Bid/Ask Aggressor Footprint:** Custom WebGL2/Canvas rendering overlay displaying real-time bid-ask volume clusters inside individual candle bodies.  
* **Imbalance Highlighting:** Configurable diagonal and horizontal volume imbalance detection (e.g., 300% bid aggression over ask).  
* **Cumulative Volume Delta (CVD):** Real-time and session-anchored CVD tracking aggressor buying versus selling pressure.  
* **DOM Ladder & Absorption Detection:** Interactive Depth of Market ladder visualizing resting liquidity, passive limit absorption, and iceberg order replenishment.  
* **Uncapped Storage:** All tick and order book updates stream directly into DuckDB/Parquet with zero per-chart label, marker, or duration constraints.

### **4\. Open Historical Data Export \+ Strategy API & SDK**

* **Zero Data Hostage:** One-click bulk export of raw tick, L2 order book, and OHLCV data into compressed Apache Parquet, CSV, or Arrow formats.  
* **Native Strategy SDK:** Dedicated Python (`quantterminal`) and TypeScript (`@quantterminal/sdk`) packages allowing external Jupyter notebooks, automated scripts, and external AI agents to pull data, register callbacks, and dispatch live orders directly.

### **5\. DEX-Native Execution with WalletConnect & EIP-712**

* **Session Key Architecture:** Secure WalletConnect v2 integration that prompts the trader for a single EIP-712 session delegation signature, allowing an ephemeral, local agent key to execute trades without exposing the master cold storage key.  
* **Native Hyperliquid & dYdX Integration:** High-speed WebSocket order placement, instant cancel-all, liquidation distance monitoring, and margin rebalancing for perpetual contracts.  
* **Unified Accounting:** Merges decentralized on-chain collateral and centralized broker balances into a single consolidated portfolio ledger.

### **6\. Accountability-Scored Social Feed**

* **Cryptographic Signal Verification:** Public trade ideas require an immutable cryptographic signature linked to an existing paper or live broker execution ticket at the exact timestamp of publication.  
* **Reputation Algorithm:** Traders are ranked by a transparent, risk-adjusted metric based on Realized R-Multiple, Sortino Ratio, and Calmar Ratio.  
* **Anti-Hindsight Protections:** Trade ideas cannot be retroactively edited, deleted, or hid once filled. Inactive signals experience mathematical time-decay, and pump-and-dump anomalies are filtered via automated LLM semantic auditing.

### **7\. Open Creator Marketplace with Transparent Economics**

* **Permissionless Creator Onboarding:** Any quantitative developer can publish indicator libraries, execution bots, or custom chart plugins without paying upfront listing fees.  
* **WASM Sandboxing:** Creator IP is protected via compiled WebAssembly binaries; end-users run strategies with zero intellectual property leakage and zero risk of malicious arbitrary code execution.  
* **Automated Audit Pipeline:** Marketplace strategies display an immutable badge showing the exact results of the 6 Institutional Quant Validation Checks run across verified tick data.

### **8\. Real-Time Multiplayer Charting ("Google Docs for Financial Charts")**

* **CRDT Synchronization:** Powered by Yjs, enabling millisecond-accurate peer synchronization of cursor movements, trendlines, Fibonacci retracements, and text callouts across distributed teams.  
* **Price/Time Anchored Threads:** Collaborative team comments anchored directly to specific `(price, timestamp)` coordinates that remain fixed regardless of zoom or scale adjustments.  
* **Integrated Voice Huddles:** Native WebRTC audio channels for low-latency trading desk voice communications during high-volatility market sessions.

### **9\. Full-Featured Mobile Workstation**

* **Zero Functional Degradation:** Not a read-only companion app. The mobile client compiles the identical Rust/WASM computation core and Lightweight Charts engine within a responsive touch-optimized shell.  
* **On-Device Backtesting:** Run complex multi-year backtests, indicator parameter optimizations, and portfolio stress tests directly on mobile processors via DuckDB-WASM and WebAssembly multi-threading.

### **10\. Smart Alert Engine with Conditional Logic and Execution Hooks**

* **Natural-Language Alert Compiler:** Translates inputs like *"Alert me if BTC funding rate drops below 0 while RSI(14) on 1h is oversold and volume spikes 200%"* into a deterministic Abstract Syntax Tree (AST).  
* **Multi-Condition Boolean Logic:** Supports nested `AND`, `OR`, `NOT`, and `SEQUENCE` (State A followed by State B within N bars) triggers.  
* **Direct Execution Hooks:** Alerts can directly trigger automated server-side bracket orders, webhook dispatches, and push notifications without intermediate human intervention.

### **11\. Portfolio-Level Risk Cockpit with Stress Testing**

* **Institutional Risk Metrics:** Computes parametric, historical, and Monte Carlo Value-at-Risk (VaR 95/99) and Conditional Value-at-Risk (CVaR / Expected Shortfall) across multi-asset portfolios.  
* **Factor Sensitivity & Beta:** Real-time beta decomposition against global benchmarks (SPY, QQQ, BTC).  
* **Historical Shock Simulation:** Instantly stress tests active multi-asset holdings against catastrophic historical scenarios: the 2008 Lehman Collapse, March 2020 COVID Liquidity Crisis, 2022 Fed \+100bps Rate Hike Shock, and the 2022 FTX Liquidity Cascade.

### **12\. Verified Strategy Marketplace with Live Track Records**

* **Broker-Verified Track Records:** Strategy performance metrics are audited via read-only API connectors (Tradovate, IBKR, Binance, Hyperliquid), preventing fabricated performance screenshots.  
* **Copy-Trading Risk Controls:** Strict local slippage limits, global drawdown circuit breakers (auto-disconnect if copy trader drops \>5%), and proportional position-sizing rules.

### **13\. Arbitrary Session Definitions & Custom Background Coloring**

* **Custom Session Engine:** Define unlimited custom trading sessions (e.g., Asian Range 00:00-08:00 UTC, London Fix, New York AM Session, CME Overnight) with automated visual canvas background highlights.  
* **Session-Anchored Analytics:** Automatically resets and calculates session-specific metrics, including Session VWAP with 1/2/3 standard deviation bands, Initial Balance (IB), and Session Volume Profiles.

### **14\. Universal Natural-Language Screener Across All Asset Classes**

* **Cross-Market NL Queries:** Plain-English queries such as *"Find all crypto perps and US small caps breaking out of 20-day highs with daily volume \> \$10M and negative funding"* are compiled into optimized DuckDB SQL queries.  
* **Zero Latency Scanning:** Scans millions of rows across local Parquet caches in under 50 milliseconds.  
* **One-Click Alert Conversion:** Instantly convert any scanner query into a continuous background monitoring job.

### **15\. Offline-First PWA & Desktop Shell with Local Backtesting**

* **Decoupled Connectivity:** Packaged via Tauri v2 (Rust desktop) and Progressive Web App (PWA). If internet connectivity drops, local charting, indicator rendering, drawing persistence, and WASM backtests continue without interruption.  
* **Automatic State Reconciliation:** Offline paper orders, annotation changes, and local configuration tweaks automatically synchronize via CRDT merges the moment network connectivity resumes.
