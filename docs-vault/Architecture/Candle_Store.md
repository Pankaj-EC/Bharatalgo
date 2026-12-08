---
type: architecture
subsystem: data
module_path: "src/core/candleStore.ts; src/core/fnoTimeSeriesStore.ts; src/core/dataDirectory.ts"
upstream: ["[[Dhan_Historical_Service]]", "[[Candle_Schema]]"]
downstream: ["[[Market_History_API]]", "[[FNO_Backtest_API]]", "[[Persistence_and_Jobs]]"]
---
# Candle Store
**Purpose:** Persistent candle stores support provider cache reads, exact-window coverage, and canonical backtest preparation. Data directory resolution centralizes runtime paths.

## Connections
- **Upstream:** [[Dhan_Historical_Service]], [[Candle_Schema]]
- **Downstream:** [[Market_History_API]], [[FNO_Backtest_API]], [[Persistence_and_Jobs]]
- **Related Rules:** [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Distinguish a covered provider window from merely having some rows within a range.
- Keep provenance/provider source when writing; don't merge unrelated data sources as if identical.
- Scope deletes and updates to requested series/date/contract keys.
