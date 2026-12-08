---
type: quant_logic
subsystem: quant
module_path: "src/core/liveDailyRisk.ts; src/core/paperTradingRisk.ts; src/core/executionGuards.ts"
upstream: ["[[Live_Execution]]", "[[Paper_Trading]]"]
downstream: ["[[Execution_Invariants]]", "[[Integrity_Invariants]]"]
---
# Risk Controls
**Purpose:** Daily-loss assessments and margin guards block or pause execution when risk limits breach or required account data cannot be verified.

## Connections
- **Upstream:** broker position P&L, paper trade history, open-position marks, strategy/quotes → [[Live_Execution]], [[Paper_Trading]].
- **Downstream:** eligibility and paper pause/square-off decisions.
- **Related Rules:** [[Execution_Invariants]], [[Integrity_Invariants]]

## Formulas
- Live daily P&L=`Σ realizedProfit + Σ unrealizedProfit`; breached iff net P&L `≤ −maxDailyLoss`.
- Paper daily P&L=`realized net trades exiting on IST date + marked open net P&L`; equity mark includes modeled close charges.
- Equity margin heuristic: `spot×shares×20%` MIS or 100% CNC; futures `spot×quantity×14%`; option buy estimate=`max(₹30,spot×0.65%)×quantity`; multi-leg uses NSE SPAN result.

## Invariants (Bug-Check Rules)
- Missing/invalid broker P&L fields make live assessment unverified; fail closed.
- Open paper positions may be closed only at verified fresh marks; stale option quotes remain monitored.
- Margin heuristics are estimates; don't describe them as broker-confirmed available margin.
