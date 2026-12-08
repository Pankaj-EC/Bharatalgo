---
type: architecture
subsystem: data
module_path: "src/types/trading.ts (Candle); src/core/realMarketDataEngine.ts"
upstream: ["[[Market_History_API]]", "[[FNO_Backtest_API]]"]
downstream: ["[[Backtest_View]]", "[[Strategy_Signals]]", "[[Candle_Store]]"]
---
# Candle Schema
**Purpose:** Shared `Candle` is the time-series contract across provider adapters, storage, indicators, and engines. Its identity includes exchange time and numeric timestamp alongside OHLCV.

## Connections
- **Upstream:** [[Market_History_API]], [[FNO_Backtest_API]], provider normalizers.
- **Downstream:** [[Candle_Store]], [[Strategy_Signals]], [[Backtest_Engine]].
- **Related Rules:** [[Bias_and_Time_Invariants]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Sort by timestamp ascending and retain consistent seconds/milliseconds interpretation.
- Option candles need contract identity fields (`strike`, `expiryDate`, `contractSymbol`) when the path needs exact contracts.
- Aggregation preserves first open, max high, min low, last close, and summed volume.
