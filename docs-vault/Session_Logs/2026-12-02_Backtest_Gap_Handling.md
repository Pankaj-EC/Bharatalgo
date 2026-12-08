---
type: session_handoff
subsystem: data
module_path: "server.ts; src/components/BacktestView.tsx"
upstream: ["[[FNO_Backtest_API]]", "[[Market_History_API]]"]
downstream: ["[[Historical_Option_Pipeline]]", "[[Integrity_Invariants]]", "[[Backtest_View]]"]
---
# Backtest Gap Handling

## Date / objective
- 2026-12-02: Allow F&O backtests to continue across missing historical candles with visible gap warnings.

## Files changed
- `server.ts`: compare persisted spot to verified session grid; return gap ranges and partial option coverage; require at least two shared bars.
- `src/components/BacktestView.tsx`: filter simulation input to real timestamps common to spot and all legs; show missing-range warnings.
- Updated [[Historical_Option_Pipeline]], [[Backtest_View]], [[Integrity_Invariants]], [[Bias_and_Time_Invariants]], and [[00_Engine_MOC]].

## Decisions
- Never synthesize or forward-fill candles.
- Missing option timestamps are removed globally so all multi-leg simulation steps have real prices.
- Partial-period results can proceed with at least two shared timestamps. Indicators still consume the retained array by index across elapsed-time gaps.

## Verification
- Inspected the route, UI alignment gate, and `aggregateMinuteCandles` behavior in source.
- Tests were not run.

## Unresolved / follow-up
- Consider time-gap-aware indicator resets or signal suppression for unusually long gaps; current indicators see adjacent array entries as consecutive observations.
- Confirm provider gap ranges and partial result messaging with a real backtest after implementation is deployed.

## Notes to revisit
- [[Historical_Option_Pipeline]], [[Backtest_View]], [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]
