---
type: architecture
subsystem: quant
module_path: "src/core/quantAnalytics.ts; src/components/QuantAnalyticsView.tsx"
upstream: ["[[Black_Scholes]]", "[[Candle_Schema]]"]
downstream: ["[[Backtest_View]]", "[[Synthetic_Analytics_Caveat]]"]
---
# Options Analytics
**Purpose:** Provides option payoff, Greek, Monte Carlo, friction, MAE/MFE, and regime analysis utilities plus their UI. Some paths use generated/example inputs.

**Status:** Implemented analytics UI/utilities; static and stochastic examples are not historical strategy evidence → [[Synthetic_Analytics_Caveat]].

## Connections
- **Upstream:** [[Black_Scholes]], [[Candle_Schema]], user scenarios.
- **Downstream:** [[Quant_Metrics_and_Costs]], [[Synthetic_Analytics_Caveat]].
- **Related Rules:** [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Multi-leg portfolio Greeks sum signed leg Greeks times quantity/contract multiplier.
- Clearly distinguish scenario analytics and generated datasets from historical replay.
- Monte Carlo uses `Math.random` with no seed option; report stochastic assumptions and input units, not reproducible historical claims.
