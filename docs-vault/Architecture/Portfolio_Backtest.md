---
type: architecture
subsystem: quant
module_path: "src/core/portfolioBacktestEngine.ts"
upstream: ["[[Option_Valuation]]", "[[Transaction_Charges]]"]
downstream: ["[[Synthetic_Analytics_Caveat]]"]
---
# Portfolio Backtest
**Purpose:** Produces deterministic pseudo-market daily outcomes, synthetic Greeks, and replay ticks for portfolio UI. It does not consume historical candle data.

## Connections
- **Upstream:** configured legs and fixed heuristics; BS helper → [[Option_Valuation]].
- **Downstream:** displayed portfolio summary → [[Synthetic_Analytics_Caveat]].
- **Related Rules:** [[Known_Audit_Flags]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Never label results as provider-backed historical testing.
- Date range, price path, rates, and regime are hard-coded/deterministic; changing them changes the demo, not history.
- Charge turnover aggregation is an audit target; see [[Known_Audit_Flags]].
