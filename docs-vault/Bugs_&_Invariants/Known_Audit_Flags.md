---
type: invariant
subsystem: quant
module_path: "src/core/backtestEngine.ts; src/core/strategySignalEngine.ts; src/core/portfolioBacktestEngine.ts"
upstream: ["[[Backtest_Engine]]", "[[Backtest_Fill_Math]]", "[[Portfolio_Backtest]]"]
downstream: ["[[Integrity_Invariants]]", "[[Bias_and_Time_Invariants]]"]
---
# Known Audit Flags
**Purpose:** Concrete code paths to re-check because current semantics may create optimistic fills or distorted costs. These are review findings, not claims that every strategy path is affected.

## Findings
- `backtestEngine.ts`: entry signals are evaluated at candle index `i`, then the non-multi-leg entry uses that same candle's `close`; if the signal consumes close/high/low, a close fill is not generally knowable/executable without a closing-auction model. See [[Bias_and_Time_Invariants]].
- `backtestEngine.ts`: non-multi-leg entry initializes `entryPrice = candle.close * (1 + slippagePct/100)` without checking `positionSide`; for SELL entries this moves price favorably. Compare [[Backtest_Fill_Math]] `adverseFillPrice`.
- `portfolioBacktestEngine.ts`: within each simulated day, charge call uses cumulative `totalBuyTurnover/totalSellTurnover` divided by full `daysCount`; daily charge is not based on that day's turnover and may distort reported total. See [[Portfolio_Backtest]].

## Verification route
- Trace each branch and associated test before changing behavior; add regression for long vs short, signal timing, and multi-day charges.
- Keep this list updated when a flag is confirmed, fixed, or disproved; don't silently encode it as a guaranteed invariant.
