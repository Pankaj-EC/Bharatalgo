---
type: session_handoff
subsystem: data
module_path: "server.ts; src/core/operationalLogRetention.ts; src/core/adminActivityLog.ts"
upstream: ["[[Live_Market_Feed]]", "[[Historical_Option_Pipeline]]"]
downstream: ["[[Persistence_and_Jobs]]", "[[Database_Architecture]]"]
---
# Dhan Feed Diagnosis and Log Retention

## Date / objective
- 2026-12-03: Distinguish live Dhan feed health from historical option coverage failure; enforce frequent 24-hour operational-log pruning.

## Findings
- User screenshot at about 10:58 IST showed live Dhan WebSocket, 10/10 instruments, and a recent packet.
- Latest stored NIFTY job for 2025-11-01..2025-11-30 failed final verification: 8 candles absent across two series/four sessions. Dhan OHLCV parsed cleanly; no invalid rows, out-of-session rows, missing-spot drops, or strike-offset mismatches were counted.
- Missing rows were opening minutes: CE ATM-10 on Nov 4, Nov 6 (09:15-09:17), Nov 7 (09:15-09:17); PE ATM+9 on Nov 10 (09:15). This is historical provider coverage incompleteness, not evidence of a live WebSocket outage.
- The 24-hour retention policy already existed. After cleanup, zero activity events, terminal jobs, terminal tasks, or master probes older than 24h remained in the inspected project databases.

## Files changed
- `server.ts`: run existing retention cleanup at startup and every 15 minutes rather than only at the daily boundary.
- Updated [[Persistence_and_Jobs]] and [[00_Engine_MOC]].

## Verification
- Read-only SQLite queries inspected job/task/gap records and confirmed zero expired operational rows after cleanup.
- Tests and type checking were not run; `npm` is unavailable in this environment.

## Limits / next steps
- Missing historical option minutes need provider retry or a deliberate policy for genuine no-trade intervals; do not label this as a live-feed failure.
- SQLite deletes free pages for reuse but do not necessarily shrink the database file without VACUUM.

## Notes to revisit
- [[Live_Market_Feed]], [[Historical_Option_Pipeline]], [[Persistence_and_Jobs]], [[Database_Architecture]]
