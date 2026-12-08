---
type: session_handoff
subsystem: data
module_path: "src/components/AdminOptionsDatabase.tsx; server.ts; src/core/adminExportJobStore.ts"
upstream: ["[[Database_Architecture]]", "[[Historical_Option_Pipeline]]"]
downstream: ["[[Server_and_API]]", "[[Historical_Option_Pipeline]]"]
---
# Sequential Options Year Batch

## Date / objective
- 2026-12-03: Add a year-level NIFTY options downloader that runs verified month jobs sequentially.

## Files changed
- `src/components/AdminOptionsDatabase.tsx`: year batch controls, month coverage skip, one retry, local progress persistence/resume, sequential persistent job polling, feed-error pause.
- Updated [[Historical_Option_Pipeline]], [[Server_and_API]], and [[00_Engine_MOC]].

## Decisions
- Reuse the existing feasibility and persistent single-month SQLite download APIs; do not create a second downloader.
- Run January through December one job at a time; existing verified coverage is skipped, failed months remain resumable.
- Pause on authentication/network feed failures. Provider availability and successful full-year coverage cannot be guaranteed by client orchestration.

## Verification
- `npm run lint` could not start because `npm` is unavailable in this execution environment. Tests were not run.

## Data/provider state observed
- No 2025 provider job was started in this session; the runner requires an authenticated admin session on the options database page.

## Known gaps / next steps
- Select NIFTY and 2025 on the Index options database page, retain desired expiry/strike settings, and click **Download full 2025**. Resume after a page interruption with **Resume saved batch**.
- Review each month's persisted SQLite coverage and retry any failed months after resolving Dhan feed issues.

## Notes to revisit
- [[Historical_Option_Pipeline]], [[Server_and_API]], [[Database_Architecture]]
