---
type: quant_logic
subsystem: quant
module_path: "src/core/strategySignalEngine.ts; src/core/backtestEngine.ts; src/core/nseTradingSessions.ts; src/core/realMarketDataEngine.ts"
upstream: ["[[Data_Pipeline]]", "[[Strategy_Signals]]"]
downstream: ["[[Integrity_Invariants]]", "[[Quant_Metrics_and_Costs]]"]
---
# Bias and Time Invariants
**Purpose:** Historical correctness depends on using only information available at decision time and preserving exchange session boundaries across parsing, indicators, and fills.

## Connections
- **Upstream:** [[Session_Calendar]], [[Strategy_Signals]], [[Data_Pipeline]]
- **Downstream:** [[Backtest_Engine]], [[Historical_Option_Pipeline]]
- **Related Rules:** [[Known_Audit_Flags]], [[Integrity_Invariants]]

## Rules
- Indicator series are computed from candle arrays; audit each change for future-index access and same-bar signal/fill optimism.
- Crossover uses current and previous values. ORB/rule evaluation reads current candle; loop ordering defines whether a close-known signal can fill at that close.
- `backtestEngine.istMinuteOfDay` adds 330 minutes before clock checks; `exchangeDateOf` prefers date prefix in `candle.time`, else IST-adjusts timestamp.
- Canonical options workflow compares against a verified exchange session grid and canonical 1m timestamps before aggregation.
- Partial-coverage F&O runs use the timestamp intersection of real underlying and all option legs. Gaps are warnings and omitted rows, not forward-filled prices; interval aggregation drops incomplete buckets.
- Indicators currently consume the retained candle array by index. A long wall-clock gap can therefore make two nonadjacent market observations consecutive indicator inputs; interpret partial-period metrics with this caveat.
- Market holiday/session calendars are versioned code inputs, not inferred from observed data alone.

## Invariants (Bug-Check Rules)
- Normalize milliseconds vs seconds consistently; timestamps for spot and every option leg must match exactly.
- No signal may depend on candles after its timestamp; no fill before the signal is knowable.
- No synthetic missing-minute candles or cross-session forward fills may make coverage appear complete → [[Historical_Option_Pipeline]].
