# Implementation Plan: Institutional Multi-Leg Options & Portfolio Backtesting Engine (AlgoTrade IN Pro)

Reverse-engineering and surpassing **AlgoTest.in** and **Stockmock** through an institutional multi-leg F&O strategy builder, deterministic backtest replay pipeline (inspired by agentic reverse-engineering architectures), portfolio aggregation, and dual analytics suites (Day-Heatmap Matrix + Live Greeks Decay Evolution).

---

## User Review & Critical Decisions

Following our initial discovery and domain analysis, the user confirmed the core architectural specifications:

| Dimension | User-Selected Specification | Implementation Scope |
| :--- | :--- | :--- |
| **Core Centerpiece** | **Multi-Leg Options Builder + Portfolio Backtesting** | Visual leg constructor (Straddle, Strangle, Iron Condor, Iron Fly, Jade Lizard, Calendars) with multi-strategy portfolio aggregation and Day-Heatmap. |
| **Adjustment Granularity** | **Full Institutional Adjustment Rules** | **Wait-and-Trade** (momentum breakout), **Re-entry** (ASAP / Cost / Reverse), **Trailing SL** (Lock & Trail step math), and combined Stop-Loss / Take-Profit target execution per leg or portfolio. |
| **Analytics Suite** | **Dual Suite (Heatmap + Greeks Evolution)** | **Suite 1:** Interactive Mon–Fri Day-wise P&L Heatmap, Monthly/Annual Return Matrix, Drawdown Streak Analyzer.<br>**Suite 2:** Live Greeks Evolution (Delta, Gamma, Theta, Vega) with intraday Theta decay curves and Payoff diagram at expiry vs. $T+0$. |

---

## 1. Overview & Competitive Architecture

### Competitive Analysis & Reverse Engineering (AlgoTest vs. Stockmock vs. AlgoTrade IN)

```
+---------------------------------------------------------------------------------------------------------+
|                                FEATURE COMPARISON & GAP ANALYSIS                                         |
+---------------------------------------------------------------------------------------------------------+
| Feature                     | AlgoTest.in             | Stockmock               | AlgoTrade IN Pro      |
+-----------------------------+-------------------------+-------------------------+-----------------------+
| Multi-Leg Builder           | Web form-based          | Legacy modal-based      | Visual Payoff + Table |
| Strike Selection            | ATM / Points Offset     | ATM / Premium / Delta   | ATM/OTM/ITM + Delta   |
| Wait-and-Trade (Momentum)   | Points / % Breakout     | Points / % Breakout     | Points / % / ATR Band |
| Re-Entry Rules              | Re-Cost / Re-Execute    | Re-Cost / ASAP (Limit)  | ASAP / Cost / Reverse |
| Trailing SL                 | Lock & Trail (%/Pts)    | Lock & Trail (%/Pts)    | Multi-Tier Lock&Trail |
| Portfolio Backtesting       | Credit-gated batch      | Standalone basket       | Real-time Aggregator  |
| Day-wise Heatmap Matrix     | Mon-Fri Grid            | Mon-Fri Grid            | Mon-Fri + DTE Slicer  |
| Greeks Decay & Evolution    | Static Table            | None (P&L only)         | Dynamic Session Greek |
| Broker Execution            | Webhook / API           | External bridged        | Direct Kotak Neo V2   |
| Slippage & Taxes            | Simple %                | Point slippage          | Indian STT, GST, Exch |
+---------------------------------------------------------------------------------------------------------+
```

### Key Architectural Takeaways from `morluto/rea` (Reverse Engineer Anything)
1. **Deterministic State Replay**: Strategies execute against historical 1-minute and 5-minute OHLC tick arrays using an event-driven tick emulator, eliminating forward-looking bias.
2. **Modular Rule Pipelines**: Leg conditions (Entry $\to$ Wait-and-Trade $\to$ Trailing SL $\to$ Re-entry $\to$ Square-off) operate as pure state reducers without side effects, making backtests lightning fast and unit-testable.
3. **Institutional Cost Realism**: Incorporates real Indian NSE F&O transaction friction:
   - Brokerage: ₹20 / executed order (or 0.05%)
   - STT (Securities Transaction Tax): 0.0625% on sell side (options)
   - Exchange Transaction Charges: 0.053% (NSE)
   - GST: 18% on (Brokerage + Exchange turnover charges)
   - SEBI Charges: ₹10 per crore + Stamp Duty: ₹300 per crore (0.003%)

---

## 2. User Experience & Visual Design

Following the **SaaS & Dashboard Design Guidelines** (`frontend-design` & `3_saas_dashboard.md`):

### Top-Bar & Workspace Architecture
- **Header Breadcrumb**: `AlgoTrade IN / Options Terminal / Institutional Backtester` with active market status badge, capital allocation display, and 1 primary action button: `Run Portfolio Backtest` (`bg-emerald-600 hover:bg-emerald-500 font-medium px-4 py-2 text-sm rounded-lg transition-colors`).
- **Tabbed Workspace Navigation**:
  1. **Strategy Builder**: Interactive leg table with live Payoff Chart ($T+0$ vs Expiry curve), strike offsets, IV slider, and one-click presets (Short Straddle, Strangle, Iron Condor, Bull Call Spread, Bear Put Spread, Ratio Spread).
  2. **Institutional Adjustments**: Dedicated rule configurator for Wait-and-Trade, Re-entry (up to $N$ times), Trailing SL (Profit $\ge X$, Lock $Y$, Trail $Z$), and Target limits.
  3. **Portfolio Backtester**: Multi-strategy basket runner, date range selector (2020–2025), allocation weighting, and combined equity curve.
  4. **Day Heatmap & Matrix Suite**: Mon–Fri Day-wise P&L heatmap table, monthly calendar matrix with win rates, average profit/loss, and max drawdown streak.
  5. **Greeks Evolution & Decay Suite**: Dynamic session Greeks chart tracking Net Delta, Gamma, Theta, and Vega across time, plus simulated theta decay curves.
  6. **Kotak Neo Live / Paper Dispatch**: One-click deployment to live broker or simulated paper trading queue.

### Anti-AI Slop & Typography Rigor
- **Zero-Pill Discipline**: No `rounded-full` badge spam. Status indicators use subtle square-rounded badges (`rounded-md px-2 py-0.5 text-xs font-mono font-medium border border-neutral-800 bg-neutral-900/60`).
- **Tabular Numerals**: Strict `font-mono tabular-nums` for all Rupee amounts (`₹1,24,500`), strike prices, IV values, premium points, and percentage returns to eliminate layout jitter.
- **Palette**: Dark institutional slate (`#0B0F17` background, `#111827` surface panels, `#1F2937` borders) with high-contrast emerald (`#10B981`) for profit / calls and crimson (`#EF4444`) for loss / puts, plus amber (`#F59E0B`) for pending triggers.

---

## 3. Key Product Decisions & Trade-Offs

### 1. Wait-and-Trade Execution Logic
- **Decision**: Support both **Percentage Breakout** (e.g. "Enter when Call premium moves $+10\%$ above 09:20 reference") and **Point Breakout** (e.g. "Enter when Put premium moves $+15$ pts").
- **Trade-off**: Requires pre-sampling reference strike prices at strategy start time without filling immediately, and monitoring price ticks until breakout or expiry of the wait window.

### 2. Re-entry & Re-execute Mechanisms
- **ASAP (Market)**: When Leg SL is hit, immediately re-enter current strike at current market price (up to max attempts).
- **Cost (Limit)**: When Leg SL is hit, re-enter only if market price re-crosses the initial entry price.
- **Reverse**: When Leg SL is hit, re-enter the opposing direction (e.g. if Short CE is stopped out, buy CE or sell PE).

### 3. Trailing Stop Loss (Lock & Trail)
- **Lock & Step Engine**:
  - `If Profit >= X% (or ₹X), Lock Stop Loss at Cost (or +Y%)`.
  - `For every additional Z% gain, trail Stop Loss by W%`.
- This matches the exact Stockmock/AlgoTest institutional behavior that high-frequency index options sellers rely on.

---

## 4. Technical Architecture & Component Hierarchy

```
                            +-----------------------------+
                            |       TradingContext        |
                            | (Global Market & Portfolio) |
                            +--------------+--------------+
                                           |
     +-------------------+-----------------+-------------------+-------------------+
     |                   |                                     |                   |
+----+-----+       +-----+------+                        +-----+------+      +-----+------+
| Strategy |       | Adjustment |                        | Portfolio  |      | Analytics  |
| Builder  |       | Engine     |                        | Backtester |      | Suites     |
+----+-----+       +-----+------+                        +-----+------+      +-----+------+
     |                   |                                     |                   |
     | Presets (Straddle,| Wait-and-Trade Breakout             | Multi-Strategy    | Day-Heatmap
     | Strangle, IronFly)| Re-Entry (ASAP/Cost/Reverse)        | Basket Composer   | Monthly Matrix
     | Strike Offsets    | Trailing SL (Lock & Trail)          | Slippage/Tax Calc | Greeks Decay
     | Payoff Geometry   | Leg Target / Stop Loss              | Trade Log Journal | Drawdown Streak
```

### Pure Mathematical Core Modules
1. `src/core/blackScholes.ts`:
   - Exact implementation of Black-Scholes-Merton for Indian Index Options (NIFTY / BANKNIFTY / FINNIFTY).
   - Computes Theoretical Price, Call/Put Delta ($\Delta$), Gamma ($\Gamma$), Theta ($\Theta$ per day), Vega ($\mathcal{V}$), and Newton-Raphson Implied Volatility (IV) solver.
2. `src/core/optionsAdjustmentEngine.ts`:
   - Pure state machine for leg adjustments: `evaluateWaitAndTrade()`, `evaluateTrailingStopLoss()`, `evaluateReEntry()`.
3. `src/core/portfolioBacktestEngine.ts`:
   - Aggregates multiple leg configurations over historical daily/intraday sessions.
   - Computes day-of-week breakdown (Mon, Tue, Wed, Thu, Fri), monthly return grid, Sharpe, Sortino, Max Drawdown duration, and Profit Factor.
4. `src/core/optionsAdjustmentEngine.test.ts` & `src/core/blackScholes.test.ts`:
   - Rigorous unit tests run via `node --test` ensuring mathematical perfection before UI connection.

---

## 5. Step-by-Step Implementation Sequence

1. **Step 1: Black-Scholes & Greeks Engine (`src/core/blackScholes.ts`)**
   - Implement cumulative normal distribution $N(x)$, $d_1$, $d_2$, Call/Put price, Delta, Gamma, Theta, Vega, and IV solver.
   - Create unit tests in `src/core/blackScholes.test.ts` and verify with `node --test`.

2. **Step 2: Institutional Adjustment Engine (`src/core/optionsAdjustmentEngine.ts`)**
   - Implement Wait-and-Trade trigger detection, Trailing SL lock & trail step calculations, and Re-entry state transitions.
   - Create unit tests in `src/core/optionsAdjustmentEngine.test.ts` and verify with `node --test`.

3. **Step 3: Multi-Leg Options Builder Component (`src/components/MultiLegOptionsBuilder.tsx`)**
   - Strike selection matrix: ATM, OTM 1-10, ITM 1-10, Custom Strike, Delta-targeted strike.
   - Leg parameters: Buy/Sell, Call/Put, Lots, Expiry (Current/Next), Stop Loss (% / Pts), Take Profit (% / Pts).
   - Live Expiry Payoff Curve chart with break-even points, max profit, and max risk.
   - One-click strategy template injector (Short Straddle, Strangle, Iron Fly, Iron Condor, Bull Call Spread, Bear Put Spread).

4. **Step 4: Adjustment Rules Panel (`src/components/LegAdjustmentsConfig.tsx`)**
   - Wait-and-Trade controls: Type (% / Points / Directional Breakout), Wait Window (minutes).
   - Re-entry rules: Mode (ASAP / Cost / Reverse), Max Re-entries ($1$–$10$).
   - Trailing SL: Initial Trigger $\to$ Lock Level $\to$ Trail Step.

5. **Step 5: Day Heatmap & Monthly Matrix (`src/components/DayHeatmapMatrixView.tsx`)**
   - Day-of-Week breakdown table (Monday through Friday) showing Win Rate, Average P&L, Total P&L, Max Win, Max Loss.
   - Interactive Monthly Calendar Grid (Year $\times$ Month) colored green/red with tooltip details.
   - Drawdown streak analyzer showing underwater recovery periods.

6. **Step 6: Greeks Evolution & Theta Decay View (`src/components/GreeksEvolutionView.tsx`)**
   - Intraday Greek evolution curve (09:15 to 15:30) tracking Portfolio Delta, Gamma, Theta, and Vega.
   - Theoretical Theta decay curve over Days-to-Expiry (DTE $7 \to 0$) demonstrating time decay edge for option sellers.

7. **Step 7: Portfolio Strategy Aggregator & Navigation Integration**
   - Wire the new engines into `TradingContext` and provide seamless tab switching in the main application.
   - Support one-click deployment to Kotak Neo Live API or Paper Trading.
   - Compile and verify full applet integrity (`compile_applet`).

---

## 6. Verification & Acceptance Criteria
- [ ] Black-Scholes formula matches standard benchmark values (Put-Call Parity, Delta bounds $[0, 1]$ and $[-1, 0]$).
- [ ] Leg adjustment engine handles Wait-and-Trade triggers, Trailing SL steps, and Re-entry limits deterministically without regression.
- [ ] Unit tests pass cleanly with `node --test`.
- [ ] Zero TypeScript errors via `tsc --noEmit` and successful applet build via `compile_applet`.
- [ ] Day Heatmap and Greeks Evolution charts render smoothly with zero layout jitter and tabular numbers.
