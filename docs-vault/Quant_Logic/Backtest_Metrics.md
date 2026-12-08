---
type: quant_logic
subsystem: quant
module_path: "src/core/calculations.ts (calculateBacktestMetrics)"
upstream: ["[[Backtest_Engine]]", "[[Transaction_Charges]]"]
downstream: ["[[Backtest_View]]", "[[Integrity_Invariants]]"]
---
# Backtest Metrics
**Purpose:** Converts completed net-P&L trades into equity, win/loss summaries, drawdown, Sharpe, duration, expectancy, and calendar aggregates.

## Connections
- **Upstream:** timestamped trades with gross/net/cost fields → [[Backtest_Engine]], [[Transaction_Charges]].
- **Downstream:** metrics shown by [[Backtest_View]].
- **Related Rules:** [[Integrity_Invariants]], [[Known_Audit_Flags]]

## Formulas
- Win rate=`winning trades / total trades`; profit factor=`sum positive net P&L / abs(sum negative net P&L)`; no loss with wins returns sentinel `99.9`.
- Equity starts at initial capital; drawdown=`running peak−equity`; drawdown percent uses peak equity.
- Daily return=`daily net P&L / prior daily equity`; Sharpe=`(mean daily return−risk-free daily rate)/sample SD×√252`.
- `expectancy` is assigned average trade net P&L; `grossPnl` sums trade gross field when supplied.

## Invariants (Bug-Check Rules)
- Denominators and empty data need finite explicit policies; sentinel profit factor is not infinity.
- Period aggregation uses exit date first, then trade timestamp; date normalization must retain exchange day.
- Don't use trade-sequence drawdown as a substitute for intratrade MTM drawdown; engine overrides drawdown from sampled marks.
