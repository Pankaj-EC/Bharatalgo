---
type: quant_logic
subsystem: quant
module_path: "src/core/optionLegRisk.ts"
upstream: ["[[Backtest_Engine]]", "[[Historical_Option_Pipeline]]"]
downstream: ["[[Execution_Model]]", "[[Execution_Invariants]]"]
---
# Option Leg Risk
**Purpose:** Derives leg-specific stop/target thresholds, trailing stop state, and OHLC touch checks for historical multi-leg options.

## Connections
- **Upstream:** leg risk config and exact option candle → [[Backtest_Engine]], [[Historical_Option_Pipeline]].
- **Downstream:** entry/exit state → [[Execution_Model]].
- **Related Rules:** [[Execution_Invariants]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Long stop never moves downward; short stop never moves upward.
- Check stop before target when both touch within one bar → [[Execution_Invariants]].
- Invalid negative or nonfinite thresholds must be rejected before evaluation.

## Formulas and checks
- Percent SL: short `entry×(1+p)`, long `entry×(1−p)`; percent target reverses signs.
- Point SL/target offsets entry in adverse/favorable direction by action; premium-price mode uses configured absolute premium.
- Long trail tracks max observed premium and stops monotonically rise; short tracks minimum premium and stops monotonically fall.
- Short stop touch=`bar.high≥stop`; short target=`bar.low≤target`; long uses low for stop, high for target.
