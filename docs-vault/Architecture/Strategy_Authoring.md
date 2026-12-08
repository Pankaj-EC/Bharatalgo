---
type: architecture
subsystem: frontend
module_path: "src/components/StrategyBuilderView.tsx; src/core/strategyPromptParser.ts; server.ts (/api/ai/strategy-from-prompt)"
upstream: ["[[Trading_Context]]", "[[Authentication_and_Config]]"]
downstream: ["[[Strategy_Signals]]", "[[Backtest_View]]", "[[Paper_Trading]]", "[[Live_Execution]]"]
---
# Strategy Authoring
**Purpose:** Strategy UI accepts structured builder inputs and natural-language prompts, then stores validated strategy configuration in authenticated workspace state.

**Status:** Implemented. Deterministic prompt parsing is present; optional Gemini synthesis depends on server configuration and can fall back/return unavailable.

## Connections
- **Upstream:** builder UI and prompt → `strategyPromptParser.ts` / server AI route.
- **Downstream:** saved strategy is consumed by [[Strategy_Signals]], [[Backtest_View]], [[Paper_Trading]], and manually confirmed [[Live_Execution]].
- **Related Rules:** [[Integrity_Invariants]], [[Execution_Invariants]]

## Invariants (Bug-Check Rules)
- Preserve explicit legs, BUY/SELL action, CE/PE type, expiry, strike criteria, size, and configured times.
- Validate and persist account strategy state through `userWorkspaceStore`; browser draft is not canonical.
- AI output is a candidate strategy; validate against shared schema before execution.
