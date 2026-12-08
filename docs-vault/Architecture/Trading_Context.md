---
type: architecture
subsystem: frontend
module_path: "src/context/TradingContext.tsx"
upstream: ["[[Server_and_API]]", "[[Candle_Schema]]"]
downstream: ["[[Backtest_View]]", "[[Paper_Trading]]", "[[Live_Execution]]"]
---
# Trading Context
**Purpose:** React provider exposes account, preferences, market quotes/history, and backtest actions to UI components. It is the browser-side API adapter, not server authority.

## Connections
- **Upstream:** `/api/auth/session`, `/api/market/history`, workspace/paper APIs → [[Server_and_API]]
- **Downstream:** [[Backtest_View]], [[Live_Execution]], [[Paper_Trading]]
- **Related Rules:** [[Candle_Schema]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- `fetchHistoricalDataWithMeta` carries abort signal and metadata; callers must honor errors and empty history.
- Authenticated account state comes from server endpoints; browser storage is limited to drafts/fallback preferences.
- Market-data routing is locked to Dhan on startup; provider response metadata still does not prove full-window completeness.
