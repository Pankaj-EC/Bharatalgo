---
type: session_handoff
subsystem: data
module_path: "src/components/AdminOptionsDatabase.tsx; server.ts (/api/admin/market-data/dhan-options/jobs)"
upstream: ["[[Historical_Option_Pipeline]]", "[[Persistence_and_Jobs]]"]
downstream: ["[[Database_Architecture]]", "[[Server_and_API]]"]
---
# Year Batch Partial Months

## Date / objective
- 2026-12-03: Diagnose why the NIFTY 2025 year run displayed failed months and adjust batch status handling.

## Findings
- Month jobs Jan-Apr 2025 failed their final exact-grid completeness verification, not provider authentication: Jan 14, Feb 43, Mar 19, Apr 24 expected candles missing in the latest stored failures. Error examples show missing 09:15 opening candles across selected option series; successful rows were retained.
- The admin screenshot showed Dhan live/10 of 10 WebSocket instruments, while the historical archive jobs reported gaps. These are distinct paths.
- Do not report incomplete months as complete, and do not generate synthetic option bars to cover no-trade/omitted minutes.

## Files changed
- `src/components/AdminOptionsDatabase.tsx`: classify final `SQLite still lacks ...` job results as partial, continue the year sequence, and show full/partial/blocked counts separately. Transient failures retain one retry; feed auth/network failures pause.
- Updated [[Historical_Option_Pipeline]] and [[00_Engine_MOC]].

## Verification
- Read the month job statuses and errors from the project SQLite stores. The server reports a month incomplete when expected timestamps are absent.
- Type checking/tests were not run; `npm` is unavailable in this environment.

## Next step
- Reload the options page and resume the saved 2025 batch. Previously failed months will be retried; repeatable missing-minute gaps will be shown as partial while later months continue.
- Review exact gap rows before using the archive as fully covered history.
