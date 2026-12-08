---
type: architecture
subsystem: data
module_path: "src/core/dhanService.ts; src/core/fyersService.ts; server.ts (fetchDhanHistoricalCandlesCached)"
upstream: ["[[Market_History_API]]", "[[FNO_Backtest_API]]"]
downstream: ["[[Candle_Store]]", "[[Candle_Schema]]"]
---
# Historical Provider Services
**Purpose:** Provider adapters normalize historical responses into shared candles; server service calls coordinate requests, limits, caching, and persistence.

**Status:** Dhan is the configured spot/live provider. FYERS support is optional for eligible expired outer-strike history; credentials do not prove data support or completeness.

## Connections
- **Upstream:** [[Market_History_API]], [[FNO_Backtest_API]]
- **Downstream:** [[Candle_Schema]], [[Candle_Store]], [[Historical_Option_Pipeline]]
- **Related Rules:** [[Integrity_Invariants]], [[Bias_and_Time_Invariants]]

## Invariants (Bug-Check Rules)
- A provider request/credential status is not proof that requested candles were returned.
- No provider error path may generate replacement prices or silently switch to a different contract.
- Preserve provider identity and abort/cancellation behavior through normalization and storage.
- Option source labels include `dhan-individual`, `dhan-rolling`, and `fyers-expired`; preserve them through storage and export.
