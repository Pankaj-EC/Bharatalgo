---
type: quant_logic
subsystem: quant
module_path: "src/core/blackScholes.ts; src/core/quantAnalytics.ts"
upstream: ["[[Option_Valuation]]"]
downstream: ["[[Options_Analytics]]", "[[Portfolio_Backtest]]"]
---
# Black–Scholes
**Purpose:** European-option pricing and Greeks support scenario analytics. It is not the source of historical option fills.

## Connections
- **Upstream:** spot `S`, strike `K`, expiry `T`, volatility `σ`, rate `r` → [[Option_Valuation]].
- **Downstream:** [[Options_Analytics]], illustrative [[Portfolio_Backtest]].
- **Related Rules:** [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Finite positive spot, strike, time, and volatility must yield finite prices and Greeks.
- Call/put prices cannot fall below intrinsic value within numeric tolerance.
- Scenario price remains model output; historical fills require contract candles → [[Historical_Option_Pipeline]].

## Formulas
- `d1=[ln(S/K)+(r+σ²/2)T]/(σ√T)`; `d2=d1−σ√T`.
- Call=`S·N(d1)−K·e^(−rT)N(d2)`; put=`K·e^(−rT)N(−d2)−S·N(−d1)`.
- Delta call=`N(d1)`, put=`N(d1)−1`; gamma=`φ(d1)/(Sσ√T)`; vega returned per 1 vol point, theta per day.
- Implementation floors `T` and `σ`; check expiry boundary behavior before changing clamps.
