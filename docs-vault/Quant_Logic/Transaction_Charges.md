---
type: quant_logic
subsystem: quant
module_path: "src/core/calculations.ts (calculateIndianCharges); src/core/backtestEngine.ts"
upstream: ["[[Backtest_Fill_Math]]", "[[Candle_Schema]]"]
downstream: ["[[Backtest_Metrics]]", "[[Backtest_View]]"]
---
# Transaction Charges
**Purpose:** Calculates equity and F&O brokerage, STT, exchange charges, GST, SEBI and stamp duty. F&O rates resolve independently against buy and sell transaction dates.

## Connections
- **Upstream:** fill prices, quantity, segment, product and trade dates → [[Backtest_Fill_Math]].
- **Downstream:** `BrokerageBreakdown` carries gross, costs, and net → [[Backtest_Metrics]].
- **Related Rules:** [[Integrity_Invariants]], [[Known_Audit_Flags]]

## Invariants (Bug-Check Rules)
- Use execution-date schedule separately for entry and exit rates.
- Reconcile component sum to `totalCharges` and `netPnl = grossPnl - totalCharges` under the rounding policy.
- Apply turnover and quantity units consistently; option premium turnover is not underlying notional.

## Formula and checks
- Buy turnover=`buyPrice×quantity`; sell turnover=`sellPrice×quantity`; gross=`sell turnover−buy turnover`.
- Net=`gross−(brokerage+STT+exchange+GST+SEBI+stamp)`; F&O brokerage=`2×per-order amount` for entry and exit.
- GST F&O=`(brokerage+exchange+SEBI)×date-specific GST rate`; stamp duty applies to buy turnover.
- `quantAnalytics.computeFrictionDecomposition` uses blended illustrative assumptions; do not compare as identical to this date-specific schedule.
