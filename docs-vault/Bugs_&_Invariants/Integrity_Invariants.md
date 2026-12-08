---
type: invariant
subsystem: data
module_path: "src/core/historicalOptionBacktest.ts; server.ts (/api/market/fno-backtest-history); src/core/backtestEngine.ts"
upstream: ["[[Data_Pipeline]]", "[[Historical_Option_Pipeline]]", "[[Quant_Metrics_and_Costs]]"]
downstream: ["[[Backtest_Runtime]]"]
---
# Integrity Invariants
**Purpose:** Prevent plausible-looking but unsupported results when input coverage, contract identity, costs, or chronology are incomplete.

## Must never break
- Expected one-minute spot grid is derived from verified exchange sessions. Compare it to persisted rows and report each missing interval; missing timestamps are omitted, never synthesized.
- Every leg must have a genuine candle at every timestamp actually passed to simulation. `BacktestView` filters to the common timestamp intersection; fewer than two common real timestamps must fail.
- A result with gaps is partial-period evidence. Show underlying/option missing ranges and skipped-bar counts; do not label it complete coverage.
- Rolling option rows are accepted only when timestamp-specific ATM offset/strike and expiry identity verify; unresolved identity is excluded.
- Never claim a complete dataset from task status or row count alone; inspect SQL coverage marker, actual timestamps, provider provenance, and latest diagnostics.
- Persisted result costs and fills must reconcile: gross − fees = net; order counts and contract quantities must match executed legs.

## Fast regression targets
- Gap at first timestamp, middle timestamp, and final timestamp for one leg; partial underlying session; expiry boundary; duplicate timestamp; provider conflict.
- See [[Bias_and_Time_Invariants]], [[Execution_Invariants]], and `PROJECT_ISSUES_AND_REMEDIATION.md` for operational context (timestamped, may be stale).
