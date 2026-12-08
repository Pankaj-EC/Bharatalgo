---
type: architecture
subsystem: api
module_path: "server.ts (/api/market/history); src/context/TradingContext.tsx"
upstream: ["[[Trading_Context]]", "[[Dhan_Historical_Service]]", "[[Candle_Store]]"]
downstream: ["[[Backtest_View]]", "[[Data_Pipeline]]"]
---
# Market History API
**Purpose:** Authenticated `GET /api/market/history` returns spot candles from Dhan/cache and metadata used by regular charting and backtest preparation.

**Status:** Implemented in server route; runtime history availability is provider- and range-dependent.

## Connections
- **Upstream:** [[Trading_Context]] query; [[Dhan_Historical_Service]], [[Candle_Store]].
- **Downstream:** `BacktestView` and charts consume `{candles, source, dataProvider, range, sqlCache?, meta?}`.
- **Related Rules:** [[Candle_Schema]], [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]

## Invariants (Bug-Check Rules)
- Exact date range requires both `startDate` and `endDate`; canonical mode constrains supported interval and uses 1m base data.
- Provider errors and fewer than two bars return errors; no synthetic prices are supplied.
- Metadata/provenance is part of the response contract; preserve it when adapting callers.
