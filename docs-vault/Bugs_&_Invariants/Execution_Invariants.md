---
type: invariant
subsystem: backend
module_path: "src/core/backtestEngine.ts; src/core/executionGuards.ts; src/core/dhanExecutionAdapter.ts; src/core/liveExecutionCoordinator.ts"
upstream: ["[[Execution_Model]]", "[[Quant_Metrics_and_Costs]]"]
downstream: ["[[Integrity_Invariants]]"]
---
# Execution Invariants
**Purpose:** Keep historical fill assumptions conservative and live order lifecycle safe under partial, rejected, or uncertain broker responses.

## Must never break
- Backtest adverse fill price: `reference × (1 ± (slippage% + spread%/2)/100)`; clamp configured friction nonnegative.
- Same bar touches stop and target → stop wins. Trail state learned from the current bar is eligible starting next bar.
- F&O BUY legs sequence before SELL legs; quantities are positive whole units. Margin and risk checks apply before eligible execution.
- Live dispatch requires server-side readiness, current quote/margin/risk checks, kill switch clear, password, and exact preview hash plus typed confirmation.
- On uncertain live placement reconcile by correlation ID; never blindly retry. Multi-leg partial/rejected/uncertain execution halts the remaining sequence.

## Debug route
- Backtest fills/costs: `backtestEngine.ts`, `calculations.ts` → [[Execution_Model]], [[Quant_Metrics_and_Costs]].
- Live validation/sequence: `executionGuards.ts`, `server.ts` live routes, `dhanExecutionAdapter.ts`, `liveExecutionCoordinator.ts`.
