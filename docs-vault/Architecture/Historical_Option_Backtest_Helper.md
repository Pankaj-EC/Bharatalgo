---
type: architecture
subsystem: data
module_path: "src/core/historicalOptionBacktest.ts; src/core/historicalOptionRequest.ts; src/core/historicalOptionCoveragePlan.ts"
upstream: ["[[Historical_Option_Pipeline]]", "[[Candle_Schema]]"]
downstream: ["[[FNO_Backtest_API]]", "[[Backtest_Engine]]"]
---
# Historical Option Backtest Helpers
**Purpose:** Validate stored option rows against requested timestamp-specific strike/offset, expiry, and session expectations; select candles for exact strategy legs.

**Status:** Implemented for the supported stored row identities and intervals; ambiguous or unresolved rows remain ineligible.

## Connections
- **Upstream:** verified spot timestamps and stored option rows → [[Historical_Option_Pipeline]].
- **Downstream:** per-leg candle series → [[FNO_Backtest_API]], [[Backtest_Engine]].
- **Related Rules:** [[Session_Calendar]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- `findMissingExpectedTimestamps` is a set difference; expected order remains chronological.
- Rolling rows must resolve to expected strike at each timestamp and verified expiry before acceptance.
- A missing or ambiguous contract row stays missing; never fill by nearest strike or adjacent time.
