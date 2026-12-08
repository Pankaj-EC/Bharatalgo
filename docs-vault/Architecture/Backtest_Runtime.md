---
type: architecture
subsystem: frontend
module_path: "src/components/BacktestView.tsx; src/context/TradingContext.tsx; src/core/backtestWorkerClient.ts; src/workers/backtest.worker.ts; src/core/backtestEngine.ts"
upstream: ["[[Data_Pipeline]]", "[[Historical_Option_Pipeline]]", "[[Strategy_Signals]]"]
downstream: ["[[Execution_Model]]", "[[Quant_Metrics_and_Costs]]", "[[Integrity_Invariants]]"]
---
# Backtest Runtime
**Purpose:** `BacktestView` prepares a selected date window, obtains real market candles, and runs the deterministic event loop. `backtestEngine.ts` owns signals, fills, position lifecycle, and result aggregation.

**Status:** Implemented; data completeness still depends on provider coverage and should not be inferred from UI workflow alone.

## Connections
- **Upstream:** [[Backtest_View]], [[Data_Pipeline]], [[Historical_Option_Pipeline]]
- **Downstream:** [[Backtest_Worker]], [[Backtest_Engine]], [[Backtest_Metrics]]
- **Related Rules:** [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]

## Invariants (Bug-Check Rules)
- Strategy/risk configuration is validated before iteration; F&O product runs require real candles for every configured leg (synthetic fixtures are test-only).
- Signals are evaluated per candle after indicator series are built; inspect `strategySignalEngine.ts` and loop ordering for lookahead changes.
- Multi-leg option marks are timestamp-keyed; missing leg data cannot be silently forward-filled.
