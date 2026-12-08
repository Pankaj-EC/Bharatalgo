---
type: architecture
subsystem: backend
module_path: "src/core/dhanExecutionAdapter.ts; src/core/liveExecutionCoordinator.ts; src/core/liveOrderPreview.ts; src/core/executionGuards.ts; server.ts (/api/broker/live-preview,/api/broker/live-deploy)"
upstream: ["[[Server_and_API]]", "[[Execution_Model]]"]
downstream: ["[[Persistence_and_Jobs]]", "[[Execution_Invariants]]"]
---
# Live Execution
**Purpose:** A manually confirmed Dhan basket flow validates readiness, previews and persists an intent, then sequences broker orders with reconciliation for uncertain results.

**Status:** Implemented as gated manual basket execution. Automated dispatch from live strategy signals is not implemented by this flow.

## Connections
- **Upstream:** account credentials, strategy legs, quotes, margin, explicit confirmation → [[Server_and_API]].
- **Downstream:** adapter/coordinator call Dhan and persist intent/events → [[Persistence_and_Jobs]].
- **Related Rules:** [[Execution_Invariants]]

## Invariants (Bug-Check Rules)
- Dispatch defaults disabled; all readiness, risk, kill-switch, password, preview-hash, and typed-confirmation gates must pass.
- Buy-first sequence; stop dispatch after partial, rejected, or uncertain outcome.
- Reconcile uncertain placement by correlation ID; never blind retry or imply a preview is an order.
