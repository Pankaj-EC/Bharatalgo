---
type: quant_logic
subsystem: quant
module_path: "src/core/strategySignalEngine.ts"
upstream: ["[[Candle_Schema]]"]
downstream: ["[[Strategy_Signals]]", "[[Backtest_Engine]]"]
---
# Indicator Math
**Purpose:** Implements the indicator series used by strategy rules. Initialization and session reset behavior are part of the strategy semantics.

## Connections
- **Upstream:** ordered OHLCV → [[Candle_Schema]].
- **Downstream:** [[Strategy_Signals]], [[Backtest_Engine]].
- **Related Rules:** [[Bias_and_Time_Invariants]], [[Known_Audit_Flags]]

## Invariants (Bug-Check Rules)
- Output at index `i` uses no candle after `i`.
- VWAP resets on exchange-local session date; missing volume contributes zero weight.
- Preserve explicit warm-up seeds and period validation.

## Formulas and checks
- EMA: `k=2/(n+1)`; `EMA[i]=P[i]k+EMA[i-1](1-k)`. Seed is first `n` mean; earlier slots copy input prices.
- RSI: initial average gains/losses over `n`, then Wilder smoothing `(prev×(n−1)+current)/n`; `RSI=100−100/(1+avgGain/avgLoss)`.
- Supertrend TR=`max(H−L,|H−prevC|,|L−prevC|)`; ATR uses EMA here. VWAP uses session-reset typical-price volume weights.
- Short histories, zero loss/volume, and seed bars have explicit fallback behavior; preserve it or change with regression coverage.
