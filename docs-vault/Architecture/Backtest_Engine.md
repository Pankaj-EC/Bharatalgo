---
type: architecture
subsystem: quant
module_path: "src/core/backtestEngine.ts"
upstream: ["[[Candle_Schema]]", "[[Strategy_Signals]]", "[[Historical_Option_Pipeline]]"]
downstream: ["[[Backtest_Fill_Math]]", "[[Transaction_Charges]]", "[[Backtest_Metrics]]"]
---
# Backtest Engine
**Purpose:** `generateSimulationTimeline` runs the candle-indexed position state machine; `executeHistoricalBacktest` returns its metrics. Engine version currently `1.1.0`.

**Status:** Implemented; known fill-timing/side audit questions are tracked in [[Known_Audit_Flags]].

## Connections
- **Upstream:** [[Candle_Schema]], [[Strategy_Signals]], optional per-leg option candles → [[Historical_Option_Pipeline]].
- **Downstream:** [[Backtest_Fill_Math]], [[Transaction_Charges]], [[Backtest_Metrics]].
- **Related Rules:** [[Execution_Invariants]], [[Integrity_Invariants]], [[Known_Audit_Flags]]

## Invariants (Bug-Check Rules)
- Validate strategy conditions and leg risk before iteration; require real candles for every F&O leg except isolated fixture tests.
- Option leg lookup is exact timestamp; a gap stops new evaluation and closes at the last complete priced timestamp if in a position.
- Engine semantic changes require version bump; stop/target ordering and fill assumptions are result metadata.
