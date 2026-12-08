---
type: moc
subsystem: architecture
module_path: "README.md; src/App.tsx"
upstream: []
downstream: ["[[System_Architecture]]", "[[Backtest_Runtime]]", "[[Data_Pipeline]]", "[[Quant_Metrics_and_Costs]]", "[[Integrity_Invariants]]"]
---
# AlgoTrade IN Engine Map

> Agent entry point. Active application is the original Node.js/TypeScript project. Source is authoritative; this vault is a compact navigation index.

**Status vocabulary:** Implemented = present in active source; Partial = code exists but depends on incomplete coverage, provider acceptance, or constrained scope; Planned = explicitly recorded future work; Deprecated = retained only for compatibility/history. Do not promote a README claim without source confirmation.

- No capability was labeled Planned or Deprecated because inspected source/docs did not establish either status. Automated live strategy-signal dispatch is not implemented; see [[Live_Execution]].

## Runtime map

- Strategy authoring and execution: [[Strategy_Authoring]] -> [[Strategy_Signals]] -> [[Backtest_Engine]], [[Paper_Trading]], or manually confirmed [[Live_Execution]].
- Supporting maps: [[Live_Market_Feed]], [[Authentication_and_Config]], [[Database_Architecture]], [[Build_Test_Deploy]].

```mermaid
flowchart LR
  UI[React UI] --> CTX[TradingContext]
  CTX --> API[Express API]
  API --> PROVIDER[Dhan REST / WebSocket]
  API --> DB[(SQLite + candle cache)]
  API --> VIEW[BacktestView]
  VIEW --> WORKER[Web Worker]
  WORKER --> ENGINE[Backtest engine]
  ENGINE --> METRICS[Trades, P&L, metrics]
```

- UI/shared state: [[Trading_Context]] → [[Backtest_View]] → [[Backtest_Worker]] → [[Backtest_Engine]].
- Spot: [[Market_History_API]] → [[Dhan_Historical_Service]] / [[Candle_Store]] → [[Backtest_View]].
- Options: [[FNO_Backtest_API]] → [[Historical_Option_Backtest_Helper]] + [[Session_Calendar]] → worker.
- F&O gaps: the verified session grid remains the expected baseline; missing ranges are warned and shared real timestamps feed simulation â†’ [[Historical_Option_Pipeline]] and [[Integrity_Invariants]].
- Server/API: [[Server_and_API]]; persistence: [[Persistence_and_Jobs]], [[Candle_Store]].
- Historical options storage: [[Server_and_API]]; the admin page collects selected years as sequential, resumable monthly jobs and marks success only after SQLite coverage verification.
- Math: [[Indicator_Math]], [[Backtest_Fill_Math]], [[Transaction_Charges]], [[Backtest_Metrics]], [[Risk_Controls]], [[Black_Scholes]], [[Option_Leg_Risk]].
- Other execution modes: [[Paper_Trading]], [[Live_Execution]].

## Fast bug-check route

1. Confirm exact source and test file: `src/core/<module>.ts` and adjacent `*.test.ts`.
2. For any historical result inspect [[Integrity_Invariants]] and [[Bias_and_Time_Invariants]].
3. For option results inspect [[Historical_Option_Pipeline]]; only genuine timestamps common to spot and every leg may reach simulation, and partial coverage must remain visible.
4. For P&L inspect [[Execution_Model]] and [[Quant_Metrics_and_Costs]]; keep gross, friction, and net values distinct.

## Scope and evidence

- Core product paths: historical backtests, options analytics, paper trading, live order preview/dispatch, admin market-data management.
- `portfolioBacktestEngine.ts` contains deterministic pseudo-market outcomes and generated replay ticks; do not describe it as provider-backed historical evidence. See [[Synthetic_Analytics_Caveat]].
- `PROJECT_ISSUES_AND_REMEDIATION.md`, `DATA_INTEGRITY_BASELINE_NIFTY_2026-11.md`, and `ADMIN_AND_OPTIONS_DATABASE_GUIDE.md` preserve useful historical/operational evidence; timestamped counts are not live state.
- External provider acceptance and database contents are not inferred from source existence or historic notes.

## Note index

- Project map additions: [[Strategy_Authoring]], [[Live_Market_Feed]], [[Authentication_and_Config]], [[Database_Architecture]], [[Build_Test_Deploy]].
- Latest handoff: [[2026-12-04_Admin_Options_Repair_Date_Range]].
- Reusable handoff template: [[Dev_Log]].

- Architecture: [[System_Architecture]] · [[Trading_Context]] · [[Backtest_View]] · [[Backtest_Worker]] · [[Backtest_Engine]] · [[Data_Pipeline]] · [[Historical_Option_Pipeline]] · [[Server_and_API]] · [[Persistence_and_Jobs]]
- Quant: [[Strategy_Signals]] · [[Indicator_Math]] · [[Backtest_Fill_Math]] · [[Transaction_Charges]] · [[Backtest_Metrics]] · [[Black_Scholes]]
- Bug checks: [[Integrity_Invariants]] · [[Execution_Invariants]] · [[Known_Audit_Flags]] · [[Bias_and_Time_Invariants]]
- Graph: open native Graph View or the plugin command **Open 3D Graph**; colors are seeded in `.obsidian/graph.json` and `.obsidian/plugins/new-3d-graph/data.json`.
