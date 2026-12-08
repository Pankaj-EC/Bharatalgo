---
type: architecture
subsystem: backend
module_path: "src/core/backtestEngine.ts; src/core/executionGuards.ts; src/core/optionLegRisk.ts; src/core/dhanExecutionAdapter.ts; src/core/liveExecutionCoordinator.ts"
upstream: ["[[Backtest_Runtime]]", "[[Historical_Option_Pipeline]]"]
downstream: ["[[Quant_Metrics_and_Costs]]", "[[Execution_Invariants]]"]
---
# Execution Model
**Purpose:** Historical simulation models adverse OHLC-close fills and costs. Separate live execution code gates and sequences manually confirmed Dhan orders; paper execution has its own virtual-fill engine.

**Status:** Historical, paper, and manual live paths are implemented separately; do not interpret one path's fills as another's.

```mermaid
flowchart LR
  SIGNAL[Strategy signal] --> VALIDATE[Config + risk validation]
  VALIDATE --> HIST[Historical engine + candle fills]
  VALIDATE --> PAPER[Paper worker + sampled quote marks]
  VALIDATE --> PREVIEW[Live preview + readiness checks]
  PREVIEW --> CONFIRM[Password + exact preview confirmation]
  CONFIRM --> BROKER[Dhan sequenced dispatch + reconcile]
  HIST --> COSTS[Charges + P&L metrics]
  PAPER --> STORE[(Paper state DB)]
  BROKER --> LIVE[(Live intent/event DB)]
```

## Connections
- **Upstream:** [[Backtest_Engine]], [[Historical_Option_Pipeline]], [[Option_Leg_Risk]]
- **Downstream:** [[Backtest_Fill_Math]], [[Transaction_Charges]], [[Backtest_Metrics]], [[Live_Execution]], [[Paper_Trading]]
- **Related Rules:** [[Execution_Invariants]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- For the backtest, a BUY fill is adverse upward and SELL adverse downward; exit uses the opposite side.
- Same bar touching both stop and target resolves stop first; trailing stops learned from a bar activate on a later bar.
- Live order dispatch requires current preview/readiness/confirmation gates; never treat backtest or paper fills as broker execution → [[Execution_Invariants]].
