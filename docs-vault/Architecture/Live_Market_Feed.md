---
type: architecture
subsystem: data
module_path: "src/core/dhanLiveMarketFeed.ts; src/core/dhanService.ts; server.ts (/api/market/quotes)"
upstream: ["[[Authentication_and_Config]]", "[[Dhan_Historical_Service]]"]
downstream: ["[[Trading_Context]]", "[[Paper_Trading]]"]
---
# Live Market Feed
**Purpose:** Server maintains Dhan's authenticated WebSocket quote stream and serves cached quotes to the browser and paper worker, with paced REST snapshots as fallback.

**Status:** Implemented in code; real-session freshness and credential/provider acceptance require runtime verification.

## Connections
- **Upstream:** Dhan instrument resolution + market-feed credentials → [[Authentication_and_Config]].
- **Downstream:** `/api/market/quotes` → [[Trading_Context]]; sampled quotes also support [[Paper_Trading]].
- **Related Rules:** [[Integrity_Invariants]], [[Risk_Controls]]

## Invariants (Bug-Check Rules)
- Keep access tokens server-side; do not expose WebSocket credentials in quote responses.
- Quote rows retain provider timestamp/source; REST fallback is not falsely labeled as WebSocket data.
- Server cache is shared and paced; UI polling must not trigger an unbounded provider request per browser poll.

## Flow
```mermaid
flowchart LR
  CREDS[Server Dhan credentials] --> STREAM[DhanQuoteStreamManager]
  STREAM --> CACHE[Timestamped quote cache]
  STREAM -. unavailable .-> REST[Dhan REST snapshot fallback]
  REST --> CACHE
  CACHE --> API[GET /api/market/quotes]
  API --> UI[TradingContext]
  CACHE --> PAPER[Paper worker]
```
