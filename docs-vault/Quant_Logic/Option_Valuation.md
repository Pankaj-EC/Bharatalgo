---
type: quant_logic
subsystem: quant
module_path: "src/core/blackScholes.ts; src/core/quantAnalytics.ts; src/core/calculations.ts"
upstream: ["[[Backtest_Runtime]]"]
downstream: ["[[Integrity_Invariants]]"]
---
# Option Valuation
**Purpose:** Black–Scholes valuation and Greeks support analytics and presentation. Historical product F&O backtests price from stored/provider option candles, not synthetic BS estimates.

## Connections
- **Upstream:** [[Black_Scholes]], [[Candle_Schema]]
- **Downstream:** [[Options_Analytics]], [[Historical_Option_Pipeline]]
- **Related Rules:** [[Integrity_Invariants]]

## Formulas
- European call: `S·N(d1) − K·e^(−rT)·N(d2)`; put: `K·e^(−rT)·N(−d2) − S·N(−d1)`.
- `d1=[ln(S/K)+(r+σ²/2)T]/(σ√T)`, `d2=d1−σ√T`; `T` is year fraction.
- `blackScholes.ts` also exposes implied-volatility search, theta-decay curve, and historical volatility helpers.
- `calculations.estimateOptionPremium` is an approximation; it must not be mistaken for contract history.

## Invariants (Bug-Check Rules)
- Inputs require positive spot/strike/volatility and defined expiry handling; avoid NaN/Infinity at `T≤0`.
- Call/put parity and intrinsic lower bounds are useful regressions for pricing changes.
- Never substitute model premium for missing historical contract rows in product backtests → [[Historical_Option_Pipeline]].
