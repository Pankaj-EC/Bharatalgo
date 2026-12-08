---
type: architecture
subsystem: frontend
module_path: "src/components/BacktestView.tsx"
upstream: ["[[Trading_Context]]", "[[Market_History_API]]", "[[FNO_Backtest_API]]"]
downstream: ["[[Backtest_Worker]]", "[[Backtest_Metrics]]"]
---
# Backtest View
**Purpose:** Collects strategy/date/interval parameters, prepares candles, aligns real F&O data across all legs, starts simulation, and presents metrics and playback.

**Status:** Implemented. The UI warns about underlying and option gaps, simulates only timestamps priced by every leg, and blocks provider errors or fewer than two shared timestamps.

## Connections
- **Upstream:** [[Trading_Context]], [[Market_History_API]], [[FNO_Backtest_API]]
- **Downstream:** [[Backtest_Worker]], [[Backtest_Metrics]]
- **Related Rules:** [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]

## Invariants (Bug-Check Rules)
- Spot rows are filtered to selected dates; fewer than two bars abort the run.
- F&O requires at least two common timestamps. Timestamps without real bars for the underlying or any leg are removed from the simulation input; the status strip reports missing ranges and skipped counts.
- No missing candle is synthesized. Results with gaps are conditional on the retained timestamps and may have discontinuous indicator history; see [[Bias_and_Time_Invariants]].
- Cancellation and provider errors clear result state; do not present stale prior metrics as the new run.
