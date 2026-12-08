---
type: architecture
subsystem: backend
module_path: "server.ts"
upstream: ["[[System_Architecture]]"]
downstream: ["[[Data_Pipeline]]", "[[Historical_Option_Pipeline]]", "[[Persistence_and_Jobs]]", "[[Execution_Model]]"]
---
# Server and API
**Purpose:** `server.ts` hosts Express APIs, auth/rate limits, Dhan/FYERS/Kotak integrations, admin data workflows, paper runtime, and Vite middleware in development.

## Connections
- **Upstream:** [[Trading_Context]], [[Backtest_View]]
- **Downstream:** [[Market_History_API]], [[FNO_Backtest_API]], [[Persistence_and_Jobs]], [[Live_Execution]]
- **Related Rules:** [[Integrity_Invariants]], [[Execution_Invariants]]

## Backtest contract (current callers)
- `GET /api/market/history`: query `symbol`, `range`, `interval`; exact range uses both `startDate` + `endDate`; canonical backtest adds `backtestCanonical=1`. Success: `{candles, source, dataProvider, range, interval, sqlCache?, meta?}`; error: `{error}`.
- `POST /api/market/fno-backtest-history`: body `{symbol, interval, startDate, endDate, legs}`. Success includes `{legSeries:[{legId,candles}], dataProvider, coverage, legCoverage, datasetSummaries, missingRanges, datasetVersion, timingsMs?}`. Each `legSeries` candle must match spot timestamps.
- Admin historical options collection: `POST /api/admin/market-data/dhan-options/feasibility` then `POST /api/admin/market-data/dhan-options/jobs` (one calendar month per job); poll `GET /api/admin/market-data/export-jobs/:id`. The year runner in `AdminOptionsDatabase` submits these sequentially and resumes from browser-saved month state.
- `GET /api/auth/session`, `/api/workspace/state`, `/api/paper/state` expose authenticated account context/state; corresponding `PUT` routes persist state.
- See `TradingContext.fetchHistoricalDataWithMeta` and `BacktestView` for current frontend parsing; keep route response and UI validation in sync.

## Invariants (Bug-Check Rules)
- Browser input is untrusted: validate symbols, dates, intervals, leg definitions, ownership, and role at route boundary.
- Do not return broker access tokens or raw provider fields to browser clients.
- A successful HTTP status alone does not establish data freshness/completeness; inspect response coverage and provenance.
