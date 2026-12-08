---
type: architecture
subsystem: api
module_path: "server.ts (/api/market/fno-backtest-history); src/components/BacktestView.tsx"
upstream: ["[[Backtest_View]]", "[[Historical_Option_Pipeline]]", "[[Candle_Store]]"]
downstream: ["[[Historical_Option_Backtest_Helper]]", "[[Backtest_Engine]]"]
---
# F&O Backtest API
**Purpose:** Authenticated `POST /api/market/fno-backtest-history` prepares underlying and exact option leg history for one backtest request.

**Status:** Implemented in route; complete datasets are not guaranteed where provider candles or verified expiry/calendar coverage are missing.

## Connections
- **Upstream:** body `{symbol,interval,startDate,endDate,legs}` from [[Backtest_View]].
- **Downstream:** `{legSeries:[{legId,candles}],coverage,legCoverage,missingRanges,datasetSummaries,dataProvider,datasetVersion}`.
- **Related Rules:** [[Session_Calendar]], [[Historical_Option_Backtest_Helper]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Unsupported interval, invalid legs, unverified session calendar, or incomplete underlying grid fails closed.
- Response series must retain leg IDs and exact timestamps; consumers verify every requested timestamp.
- HTTP success does not guarantee data coverage; check explicit coverage and missing range fields.
