---
type: quant_logic
subsystem: quant
module_path: "src/core/calculations.ts; src/core/backtestEngine.ts; src/core/quantAnalytics.ts"
upstream: ["[[Execution_Model]]", "[[Bias_and_Time_Invariants]]"]
downstream: ["[[Integrity_Invariants]]"]
---
# Quant Metrics and Costs
**Purpose:** `calculateBacktestMetrics` aggregates trade-level net P&L, equity, drawdown, risk-adjusted metrics, and period summaries. `calculateIndianCharges` provides date-sensitive costs for Indian instruments.

## Connections
- **Upstream:** [[Backtest_Engine]], [[Backtest_Fill_Math]], [[Transaction_Charges]]
- **Downstream:** [[Backtest_View]], [[Integrity_Invariants]]
- **Related Rules:** [[Integrity_Invariants]], [[Known_Audit_Flags]]

## Formulas
- Gross P&L: sell turnover − buy turnover. Net P&L: gross − brokerage − STT − exchange − GST − SEBI − stamp duty.
- Win rate = wins / trades × 100; profit factor = gross winning net P&L / absolute gross losing net P&L (check implementation's trade basis when changing).
- Drawdown = running equity peak − equity; percentage drawdown is relative to peak. Sharpe annualizes daily returns using √252 where implemented.
- F&O charge rates are selected by normalized buy and sell IST dates; `scheduleId` marks effective schedules. Equity and F&O charge branches differ.
- `quantAnalytics.computeFrictionDecomposition` is a composite illustrative estimate with blended rates, separate from transaction-date backtest charges.

## Invariants (Bug-Check Rules)
- Do not subtract costs twice: backtest trade `netPnl` and `grossPnl` are distinct inputs.
- Empty/zero-loss samples need explicit finite output policy; verify profit factor, Sharpe, duration, and percentage denominators.
- Compare drawdown against a peak that includes initial capital; keep equity curve chronology aligned to completed trades.
