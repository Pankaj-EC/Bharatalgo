---
type: architecture
subsystem: data
module_path: "src/context/TradingContext.tsx; server.ts (/api/market/history); src/core/realMarketDataEngine.ts; src/core/candleStore.ts; src/core/fnoTimeSeriesStore.ts"
upstream: ["[[Server_and_API]]", "[[Persistence_and_Jobs]]"]
downstream: ["[[Backtest_Runtime]]", "[[Historical_Option_Pipeline]]", "[[Bias_and_Time_Invariants]]"]
---
# Data Pipeline
**Purpose:** Authenticated market requests are served through Express. Dhan is the configured market-data route; server caches and SQLite series support reuse and missing-range preparation.

**Status:** Implemented for Dhan spot/history routes; actual availability depends on credentials, provider response, date range, and coverage.

```mermaid
flowchart LR
  UI[TradingContext / charts] --> HIST[GET market/history]
  HIST --> CACHE[market_cache JSON]
  HIST --> SQL[fno_market.sqlite]
  HIST --> DHAN[Dhan historical REST]
  DHAN --> NORMALIZE[Normalize + aggregate]
  NORMALIZE --> CACHE
  NORMALIZE --> SQL
  CACHE --> BT[BacktestView]
  SQL --> BT
```

## Connections
- **Upstream:** [[Market_History_API]], [[Dhan_Historical_Service]], [[Candle_Store]], [[Candle_Schema]]
- **Downstream:** [[Backtest_View]], [[Historical_Option_Pipeline]]
- **Related Rules:** [[Session_Calendar]], [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]

## Invariants (Bug-Check Rules)
- Do not infer completeness from candle count alone; compare expected session timestamps when the workflow requires it.
- A cached series is reusable only with appropriate provider/provenance metadata; provider failures must not become synthetic prices.
- Candle timestamps must stay chronological and aligned to exchange/IST session semantics → [[Bias_and_Time_Invariants]].
- Incremental updates and exact-window reads are different paths; some cached rows do not prove full-window coverage.
