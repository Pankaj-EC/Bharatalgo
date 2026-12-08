---
type: quant_logic
subsystem: quant
module_path: "src/core/portfolioBacktestEngine.ts; src/core/quantAnalytics.ts"
upstream: ["[[Quant_Metrics_and_Costs]]"]
downstream: ["[[Integrity_Invariants]]"]
---
# Synthetic Analytics Caveat
**Purpose:** Some analytics are demonstrations built from deterministic pseudo-market values, not historical replay. Their outputs must not be used as evidence of strategy edge.

## Connections
- **Upstream:** [[Portfolio_Backtest]], [[Quant_Metrics_and_Costs]]
- **Downstream:** [[Integrity_Invariants]]
- **Related Rules:** [[Known_Audit_Flags]]

## Scope
- `runPortfolioBacktest` creates weekday outcomes using `Math.sin`/`Math.cos`, fixed starting date, hard-coded behavior, and heuristic option decay.
- Its turnover/charge handling aggregates totals and divides turnover by `daysCount` for daily charges; review before treating totals as economically exact.
- Intraday Greeks and `simulationTicks` are separately generated illustrative paths with hard-coded spot, dates, volatility, and rates.
- `quantAnalytics.generateMaeMfeData` returns hard-coded sample trades; `classifyMarketRegime` returns hard-coded NIFTY/BANKNIFTY profiles; Monte Carlo uses stochastic `Math.random` paths.

## Invariants (Bug-Check Rules)
- Label generated analytics clearly; do not conflate with `backtestEngine.generateSimulationTimeline` provider-backed history.
- A claimed historical backtest must trace to genuine input candles, an explicit range, and recorded execution assumptions.
- Do not use generated replay metrics to validate a strategy or report real-world performance.
