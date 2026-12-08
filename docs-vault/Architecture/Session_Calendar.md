---
type: architecture
subsystem: data
module_path: "src/core/nseTradingSessions.ts; src/core/nseTradingHolidays.ts; src/core/historicalIndexExpiryCalendar.ts"
upstream: ["[[FNO_Backtest_API]]", "[[Dhan_Historical_Service]]"]
downstream: ["[[Historical_Option_Pipeline]]", "[[Bias_and_Time_Invariants]]"]
---
# Session Calendar
**Purpose:** Exchange calendars define expected backtest minutes and effective-dated option expiry rules. Their verified coverage bounds safe historical requests.

**Status:** Partial by design. Session/holiday baseline covers verified 2021–2026 dates; expiry inference covers NSE NIFTY, BANKNIFTY, FINNIFTY, and MIDCPNIFTY. No `historicalIndexExpiryCalendar.ts` resolver exists for SENSEX/BSE.

## Connections
- **Upstream:** requested exchange, symbol, dates → [[FNO_Backtest_API]].
- **Downstream:** expected timestamp grid and expiry identity → [[Historical_Option_Pipeline]].
- **Related Rules:** [[Bias_and_Time_Invariants]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Do not request weekend/holiday bars as session minutes; special sessions follow explicit calendar entries.
- Unknown/unverified dates must remain unknown and block completeness claims.
- Expiry is date/product-rule dependent; never use one weekday rule for all historical periods.
- `resolveNseIndexOptionExpiry` emits `exchange-calendar-inference` provenance; this resolves an expiry date, not a historical Security ID.
- NIFTY weekly weekday changes from Thursday to Tuesday at 2025-09; the other three NSE index weeklies were discontinued at their final Nov 2024 expiry, with later monthly weekday changes encoded separately.
- Calendar rules and expiry transitions are code-derived; cite/version the NSE circular evidence when editing them. Current operational evidence remains in the root November baseline/remediation notes.
