---
type: architecture
subsystem: backend
module_path: "src/core/paperTradingEngine.ts; src/core/paperTradingWorker.ts; src/core/paperTradingStore.ts; src/core/paperTradingRisk.ts"
upstream: ["[[Trading_Context]]", "[[Server_and_API]]"]
downstream: ["[[Persistence_and_Jobs]]", "[[Execution_Model]]"]
---
# Paper Trading
**Purpose:** Server worker evaluates paper bots and persists virtual positions/trades separately from historical caches and broker order state.

**Status:** Implemented as server-side virtual execution. Its sampled quotes/candles are not historical replay or broker orders.

## Connections
- **Upstream:** bot config and sampled quotes → [[Trading_Context]], [[Server_and_API]].
- **Downstream:** virtual P&L/risk state → [[Persistence_and_Jobs]], account UI.
- **Related Rules:** [[Execution_Invariants]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Paper quotes and generated candles are runtime samples, not historical market bars.
- Daily loss uses realized plus marked open P&L; stale marks must not trigger fabricated exits.
- Paper kill switch sends no broker order; keep paper state isolated from live intent/order stores.
