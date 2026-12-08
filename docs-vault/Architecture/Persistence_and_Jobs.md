---
type: architecture
subsystem: backend
module_path: "src/core/candleStore.ts; src/core/fnoTimeSeriesStore.ts; src/core/dhanHistoricalOptionStore.ts; src/core/adminExportJobStore.ts; src/core/operationalLogRetention.ts; src/core/adminActivityLog.ts; src/core/userWorkspaceStore.ts; src/core/paperTradingStore.ts"
upstream: ["[[Server_and_API]]", "[[Data_Pipeline]]"]
downstream: ["[[Historical_Option_Pipeline]]", "[[Integrity_Invariants]]"]
---
# Persistence and Jobs
**Purpose:** Server stores separate market series, user workspace, paper state, broker credentials, admin activity, and resumable import/export/download jobs. SQLite database files live under `data/` by default.

**Status:** Implemented. For file and table names see [[Database_Architecture]]; this note tracks boundaries and job lifecycle.

## Connections
- **Upstream:** [[Server_and_API]], [[Market_History_API]], [[FNO_Backtest_API]]
- **Downstream:** [[Candle_Store]], [[Historical_Option_Pipeline]], [[Paper_Trading]]
- **Related Rules:** [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Keep logical datasets separate; provider samples for paper/live must not contaminate historical candle caches.
- Resumable jobs must derive remaining work from persisted verified rows, not a stale 100% task status.
- Retention must preserve active jobs and required evidence; SQLite mutations need transaction/integrity checks.
- Operational activity, terminal download tasks, provider probes, and terminal export jobs are retained for at most 24 hours; pruning runs at startup and every 15 minutes. Active work and historical candle/gap evidence are preserved.
- Default root is project `data/`; `ALGOTRADE_DATA_DIR` can redirect SQLite, cache, session, upload, and export paths → [[Authentication_and_Config]].
