---
type: architecture
subsystem: frontend
module_path: "src/core/backtestWorkerClient.ts; src/workers/backtest.worker.ts"
upstream: ["[[Backtest_View]]", "[[Candle_Schema]]"]
downstream: ["[[Backtest_Engine]]", "[[Backtest_Metrics]]"]
---
# Backtest Worker
**Purpose:** Moves timeline simulation off the UI thread when Web Workers exist and returns a typed result or error. The same engine runs on the main thread as fallback.

## Connections
- **Upstream:** [[Backtest_View]] sends `{strategy,candles,options}`.
- **Downstream:** [[Backtest_Engine]] → `SimulationResult` → [[Backtest_View]].
- **Related Rules:** [[Integrity_Invariants]], [[Execution_Invariants]]

## Invariants (Bug-Check Rules)
- Abort terminates worker and rejects with `AbortError`; no later callback may settle the promise twice.
- Worker and fallback call the same `generateSimulationTimeline` implementation.
- Structured-clone-safe payloads only; add typed fields to shared code before sending them.
