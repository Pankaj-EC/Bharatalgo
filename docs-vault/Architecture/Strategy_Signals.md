---
type: architecture
subsystem: quant
module_path: "src/core/strategySignalEngine.ts; src/core/backtestEngine.ts"
upstream: ["[[Backtest_Runtime]]", "[[Bias_and_Time_Invariants]]"]
downstream: ["[[Execution_Model]]", "[[Integrity_Invariants]]"]
---
# Strategy Signals
**Purpose:** Build indicator series and evaluate strategy entry/exit conditions over historical candles. Includes EMA, RSI, Supertrend, SMA, session VWAP, ORB, and rule conditions.

**Status:** Implemented. Current-candle close-based signal/fill ordering remains an explicit audit concern → [[Known_Audit_Flags]].

## Connections
- **Upstream:** [[Candle_Schema]], [[Indicator_Math]], [[Backtest_Engine]]
- **Downstream:** [[Backtest_Engine]], [[Backtest_Fill_Math]]
- **Related Rules:** [[Bias_and_Time_Invariants]], [[Known_Audit_Flags]]

## Invariants (Bug-Check Rules)
- Crossover requires prior and current values; index 0 cannot fabricate a previous sample.
- Indicator at index `i` must only use candle data available at `i`; future bars in rolling windows are lookahead.
- Session VWAP reset and timestamp timezone must match the exchange session → [[Bias_and_Time_Invariants]].
