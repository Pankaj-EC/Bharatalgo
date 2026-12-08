---
type: architecture
subsystem: data
module_path: "server.ts (/api/market/fno-backtest-history); src/components/AdminOptionsDatabase.tsx; src/core/historicalOptionBacktest.ts; src/core/dhanHistoricalOptionEngine.ts; src/core/dhanHistoricalOptionStore.ts"
upstream: ["[[Data_Pipeline]]", "[[Persistence_and_Jobs]]"]
downstream: ["[[Backtest_Runtime]]", "[[Integrity_Invariants]]", "[[Execution_Model]]"]
---
# Historical Option Pipeline
**Purpose:** Prepare exact option contract series against verified underlying sessions, persist genuine bars, and report coverage gaps so simulation can use only timestamps shared by the underlying and every leg.

**Status:** Implemented with partial-coverage handling. Missing data is reported and skipped; fewer than two shared real timestamps still blocks a result. Provider coverage depends on provider availability and limits.

The admin options page can run a selected year as sequential calendar-month jobs. Each month checks SQLite first, performs provider feasibility, retries transient errors once, and verifies stored timestamps. A final `SQLite still lacks ... expected one-minute candles` result is classified as partial after the rows and exact gaps are recorded; it does not stop the year sequence or count as full coverage. Batch progress is kept in browser storage for resume; the underlying month jobs are persistent server jobs. Dhan/network authentication failures pause the sequence.

The manual repair button reloads database coverage for the month of the selected date inputs before applying its session gate. This avoids using stale visible-calendar dates when the inputs were edited independently; verified audit/calendar sessions are fallback sources if `sessionDates` is empty.

```mermaid
flowchart TD
  REQ[Legs + date range] --> GRID[Verified exchange session grid]
  GRID --> SPOT[Canonical 1m underlying]
  SPOT --> CHECK[Compare with expected session grid]
  CHECK --> WARN[Record missing spot intervals]
  WARN --> PLAN[Resolve expiry + strike on available spot timestamps]
  PLAN --> PROVIDER[Dhan rolling / exact ID / optional FYERS]
  PROVIDER --> STORE[(dhan_historical_options.sqlite)]
  STORE --> VERIFY[Verify identity + timestamps]
  VERIFY --> COVER[Find timestamps shared by spot and every leg]
  COVER --> WARN2[Report gaps; skip incomplete timestamps]
  WARN2 --> MIN{At least two shared timestamps?}
  MIN -- no --> FAIL[No result]
  MIN -- yes --> SIM[Backtest worker]
```

## Connections
- **Upstream:** [[FNO_Backtest_API]], [[Session_Calendar]], [[Candle_Store]], [[Candle_Schema]]
- **Downstream:** [[Historical_Option_Backtest_Helper]], [[Backtest_View]], [[Backtest_Engine]]
- **Related Rules:** [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]

## Invariants (Bug-Check Rules)
- Compare actual underlying one-minute candles with the verified session grid; missing ranges are returned as warnings rather than fabricated or silently filled.
- Simulate only timestamps with genuine underlying and option candles for every leg. Missing spot/option timestamps are omitted globally; at least two shared timestamps are required.
- A partial-coverage result describes the available subset, not the full requested period. Indicators consume the remaining candle sequence; see [[Bias_and_Time_Invariants]].
- Rolling rows require verified strike/expiry identity; never invent a provider Security ID or silently attribute an unresolved expiry.
- Provider attempts do not prove full coverage; see [[Dhan_Historical_Service]] and [[Session_Calendar]].
- The repair gate must compare input dates with the selected month’s verified sessions, never an unrelated visible-month snapshot; see [[Session_Calendar]].
