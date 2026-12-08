---
type: quant_logic
subsystem: quant
module_path: "src/core/backtestEngine.ts (adverseFillPrice)"
upstream: ["[[Backtest_Engine]]"]
downstream: ["[[Transaction_Charges]]", "[[Backtest_Metrics]]"]
---
# Backtest Fill Math
**Purpose:** Backtest price references OHLC close and models adverse slippage plus half the assumed full spread per fill; historical bid/ask quotes are unavailable.

## Connections
- **Upstream:** side, reference price, slippage %, spread % → [[Backtest_Engine]].
- **Downstream:** fills determine gross P&L and turnover → [[Transaction_Charges]], [[Backtest_Metrics]].
- **Related Rules:** [[Execution_Invariants]], [[Known_Audit_Flags]]

## Formula
- `impact% = max(0,slippage%) + max(0,spread%)/2`
- BUY fill=`reference×(1+impact/100)`; SELL fill=`reference×(1−impact/100)`, rounded to 2 decimals.
- Same-bar stop and target touch resolves stop first; current-bar trailing observations become active next bar.

## Invariants (Bug-Check Rules)
- Opening and closing sides must be modeled independently; a short entry is a SELL fill.
- Never apply slippage twice or subtract a spread twice.
- A candle close known only after bar completion cannot automatically represent an executable close fill → [[Known_Audit_Flags]].
