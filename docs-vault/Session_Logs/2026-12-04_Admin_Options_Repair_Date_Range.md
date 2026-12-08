---
type: session_handoff
subsystem: data
module_path: "src/components/AdminOptionsDatabase.tsx"
upstream: ["[[Historical_Option_Pipeline]]", "[[Session_Calendar]]"]
downstream: ["[[Dhan_Historical_Service]]", "[[Integrity_Invariants]]"]
---
# Admin Options Repair Date Range

## Date / objective
- 2026-12-04: Fix the admin repair action rejecting a selected range as having no verified sessions while its month analyzer displayed session gaps.

## Findings and decision
- Coverage state is keyed to the visible calendar month, while date inputs can be edited separately. The button could validate against stale `sessionDates`.
- Load coverage for the input range's month at repair time; use verified session dates, then audit rows or calendar days as fallback when the session list is empty.
- Keep provider feasibility and job creation after the local session/gap gate. No download starts for an unverified calendar or empty genuine session range.

## Files changed
- `src/components/AdminOptionsDatabase.tsx`: load selected-month coverage and use that response for session, audit, and stored-completeness checks; align the calendar month with the selected range.
- `docs-vault/Architecture/Historical_Option_Pipeline.md`: record the range/session invariant.
- `docs-vault/00_Engine_MOC.md`: link this handoff.

## Verification performed
- Traced the UI gate, database coverage endpoint, and session-calendar response fields in source.
- Tests and runtime verification were not run.

## Unresolved issues / next steps
- Reload the Options database page and retry the selected month. Provider feasibility can still reject a repair independently of this client-side session gate.
- Resume the pending Neon market/options database migration after this repair issue is confirmed.

## Notes requiring future updates
- [[Historical_Option_Pipeline]], [[Session_Calendar]], [[Integrity_Invariants]]
