---
type: architecture
subsystem: architecture
module_path: "src/App.tsx; src/context/TradingContext.tsx; src/types/trading.ts"
upstream: ["[[Server_and_API]]", "[[Persistence_and_Jobs]]"]
downstream: ["[[Backtest_Runtime]]", "[[Execution_Model]]", "[[Data_Pipeline]]"]
---
# System Architecture
**Purpose:** React/Vite frontend and Express server form one web application. `TradingContext` supplies shared auth, workspace, market data, settings, and backtest operations to views.

**Status:** Implemented. Browser entry is `src/main.tsx` -> `src/App.tsx`; backend entry is `server.ts`.

```mermaid
flowchart TB
  MAIN[src/main.tsx] --> APP[src/App.tsx]
  APP --> CTX[TradingContext]
  CTX --> VIEWS[React views]
  VIEWS --> API[Same-origin /api/*]
  API --> EXPRESS[server.ts Express]
  EXPRESS --> CORE[src/core services and stores]
  EXPRESS --> PROVIDERS[Dhan / FYERS / Kotak APIs]
  CORE --> SQLITE[(SQLite + JSON candle cache)]
```

## Connections
- **Upstream:** [[Trading_Context]], [[Server_and_API]], [[Candle_Schema]]
- **Downstream:** [[Backtest_View]], [[Paper_Trading]], [[Live_Execution]]
- **Related Rules:** [[Integrity_Invariants]], [[Execution_Invariants]]

## Invariants (Bug-Check Rules)
- Provider secrets and privileged work stay server-side; browser requests use same-origin APIs.
- Browser-local preferences/drafts are not authoritative account storage; authenticated workspace/paper state is server persisted.
- Keep historical backtest, paper simulation, and live broker dispatch as distinct execution paths.
- Development serves Vite through Express; production uses Vite-built assets with the Node server.
