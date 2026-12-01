# AlgoTrade IN: Market Data Reliability Remediation

**Status updated:** 30 November 2026, Asia/Kolkata  
**Scope:** historical index-option collection, SQLite integrity, admin diagnostics, exact-contract backtests, and live market data.  
**Data safety:** no candle/job records were edited or reset in this pass. One invalid-token standalone probe was appended to the provider-probe log; two successful provider diagnostics did not persist option candles. A read-only check found the option-candle table empty, although an earlier snapshot contained 279,547 rows. The read-only check cannot identify when or by whom those rows were removed; no restoration was attempted. No market orders were placed.

> **Latest continuation (30 November 2026, 18:30 IST):** completed an effective-dated NSE expiry resolver for NIFTY, BANKNIFTY, FINNIFTY, and MIDCPNIFTY within the verified 2021–2026 exchange calendar. It applies product weekday transitions, holiday shifts, weekly-series discontinuations, and boundary cases, then stores the resolved expiry with a `NSE_RULES_V1` provenance tag. The resolved rows are now eligible for validated ZIP export and backtests only when their concrete expiry matches the strategy at that timestamp; no historical Security ID is invented. SENSEX/BSE remains outside this expiry resolver. The focused expiry/planner/normalizer/store/archive/backtest set passes **65/65**, TypeScript lint passes, and the Vite production build passes. Read-only recheck: both SQLite databases `quick_check=ok`; option candles **0**, gap rows **0**, download tasks 378 complete / 10 failed / 0 active, export jobs 4 cancelled / 3 complete / 1 downloaded / 5 failed / 0 active. The 24-hour cleanup leaves 0 old terminal tasks, provider probes, archive jobs, and activity events. Port 3000 remains live (`/api/health` HTTP 200; PID 29800). No provider job or production candle mutation was started.

> **Current-state correction (30 November 2026, 15:54 IST):** the earlier November counts below are historical snapshots, not the live database state. The latest read-only inspection found zero rows in `dhan_historical_option_candles` across all symbols/intervals and zero rows in the gap ledger; SQLite `quick_check` is `ok`. The latest November job remains `failed` with its old 7,313-gap report. There are zero queued/running export jobs; the export-job store contains 4 cancelled, 3 complete, 1 downloaded, and 5 failed jobs. Historical option task rows contain 378 `complete`, 10 `failed`, and zero `running` records; these records do not prove candle rows still exist. A single-session ATM-7 Dhan probe previously returned 372/375 timestamps on 2026-11-05, missing 09:15–09:17, and did not store option candles. The current downloader now sends rolling-history requests one exchange session at a time so a multi-session DH-905 rejection cannot hold the whole repair range. That code path has not yet been run against a fresh full-month job. Under NSE's post-September-2025 Tuesday expiry rule, adjusted for the 10 November 2026 holiday, the nearest weekly expiry after 5 November is inferred to be 9 November. Retained Dhan snapshots lack exact NIFTY contract IDs for 9 November, so they cannot support exact-ID repair. Earlier, a stale Python read-only audit process blocked WAL truncation; after it and the app were stopped, `wal_checkpoint(TRUNCATE)` completed with `busy=0`, preserved all `dhan_%` table counts, and reduced the 1.118 GB WAL to zero. A separate runtime check returned 10/10 fresh `dhan-websocket-v2` quotes. The app server observed on port 3000 during the latest inspection was stopped after final verification; ports 3000, 4173, and 5173 are clear. NSE references: [contract specifications](https://betanseapi.nseindia.com/static/products-services/equity-derivatives-contract-specifications), [2026 F&O holiday calendar](https://nsearchives.nseindia.com/content/circulars/CMPT71923.pdf).

> **Resumed-goal update (30 November 2026, 16:40 IST):** the options database and export-job database were rechecked read-only: both `quick_check` results are `ok`; option candles and the minute-gap ledger remain at zero; task statuses are 378 complete, 10 failed, 0 running; export jobs are 4 cancelled, 3 complete, 1 downloaded, 5 failed, 0 running. No project listener is on ports 3000/4173/5173, no project Node process is running, and no provider request, job, or database mutation was started in this follow-up. The SENSEX/BSE calendar correction is code-only. Focused session tests are 10/10, `npm run lint` and `npm run build` pass.

> **Verification update (30 November 2026, 16:50 IST):** added a mocked-provider regression requiring a two-session missing range to issue two single-session Dhan rolling-option requests, with exclusive next-day `toDate` boundaries and both returned session dates retained. The focused Dhan, option-store, backtest, calendar, and live-feed checks pass **63/63**; `npm run lint` and `npm run build` pass. Read-only checks still show `quick_check=ok`, zero option candles, zero gap-ledger rows, 378 terminal-complete and 10 terminal-failed download-task rows, and 4 cancelled / 3 complete / 1 downloaded / 5 failed export jobs; no tasks or jobs are active. No project server listens on ports 3000/4173/5173; the only observed Node process is not associated with this project. No provider download was started.

> **Server update (30 November 2026, 16:53 IST):** started the project with `npm run dev` at the user's request to keep port 3000 available while editing. `GET /api/health` returned HTTP 200 with `status=ok`. The development watcher is being kept running. No database records or jobs were changed by startup.

> **Retention and active-job update (30 November 2026, 17:07 IST):** confirmed startup already invokes log pruning immediately and schedules the next run at 01:00 Asia/Kolkata. Fixed retention so records older than 24 hours are removed only from terminal download tasks and terminal export jobs; pending/running tasks and queued/running/downloading jobs survive regardless of age. Isolated checks pass 2/2, including the IST timer boundary and real SQLite row retention in a subprocess. `npm run lint` passes. No production rows were edited by the retention test. The project server remains running on port 3000.

> **Current recheck (30 November 2026, 17:22 IST):** read-only checks confirm `quick_check=ok` for the options and export-job databases; the option-candle and timestamp-gap tables each contain **0 rows**. Download history is 378 `complete`, 10 `failed`, and 0 active; export history is 4 `cancelled`, 3 `complete`, 1 `downloaded`, 5 `failed`, and 0 active. Port 3000 returns HTTP 200 from `/api/health`; the dev server is being kept running as requested. The health response does not establish quote freshness. No Dhan/FYERS request or database mutation was made.

> **Weekly-expiry guard (30 November 2026):** download feasibility and calendar coverage now reject NSE weekly BANKNIFTY, FINNIFTY, and MIDCPNIFTY sessions after their final listed expiries (13, 19, and 18 November 2024 respectively), avoiding impossible weekly requests; monthly cycles remain eligible. The dates follow [NSE circular FAOP/64506](https://nsearchives.nseindia.com/content/circulars/FAOP64506.pdf). Focused feasibility/history/provider tests pass 28/28; the separate retention checks pass 2/2; lint and build pass. This is a request-planning guard, not a claim that the present empty database has been collected.

### Progress snapshot

| Workstream | State |
|---|---|
| November integrity baseline and current database audit | ✅ Complete; current database state is rechecked read-only below |
| Downloader planning, exact gap verification, and retries | 🟡 Implemented and mocked; no fresh full-month provider collection verified |
| SQLite gap ledger, scoped deletion, health checks, and log retention | ✅ Implemented and isolated checks pass; production option candle table is empty |
| Backtest input integrity and one-minute completeness checks | 🟡 Fail-closed safeguards tested; live data-backed run remains pending |
| Admin calendar, minute analyzer, job status, and database-only archive | 🟡 Implemented and persistence-tested; authenticated browser workflow remains pending |
| Live feed recovery and freshness | 🟡 Persistent WebSocket/fallback tested; current after-hours health is not a live-session check |
| NSE historical expiry mapping and cross-exchange calendar provenance | 🟡 Effective-dated NSE mapping is implemented; SENSEX/BSE expiry and annual calendar coverage remain |
| Complete, independently verified NIFTY/BANKNIFTY minute datasets | ⬜ Pending; current option-candle table has zero rows |
| Live-provider and authenticated end-to-end acceptance | ⬜ Pending; Dhan returned repeated gaps and FYERS is not configured |

**Progress:** engineering changes are present and focused locally verified in **8/9** areas; several still need credentialed/provider or browser acceptance. **Data outcome: 0 complete datasets verified** (the option-candle table is empty). The unresolved provider and end-to-end checks are the remaining work; no completeness claim is made from code tests alone.

## Progress

### Latest follow-up

- Downloader tasks now verify normalized rows against each planned session's expected timestamps before being marked complete. A resumed job reruns any task still present in the SQL-derived missing-work plan, even if an earlier run marked that task complete after a partial response.
- Failed final verification now preserves actual verified-chunk progress instead of displaying 100% completion.
- The ZIP cancellation regression proved cancellation rejects cleanly and removes a partial archive without a process-level stream error.
- Backtest preparation compares underlying candles with the expected NSE one-minute session grid and rejects missing spot timestamps before option-leg preparation.
- Backtest completeness now counts only candles in the selected, expiry-verified option series. A separate unresolved rolling cache cannot mark the backtest complete; supported NSE rolling rows carry a rule-derived expiry and provenance tag, while those outside the resolver remain excluded. Missing minutes are sent to the gap ledger when eligible.
- Added a persistent per-timestamp gap ledger keyed by rolling-series scope. It records attempts, job/reason, resolves only when a corresponding genuine row is stored, and reopens the gap after a matching administrator deletion. The admin analyzer exposes attempt counts and provider reasons. Backtest preparation now also records exact absent one-minute timestamps for fixed ATM-relative CE/PE legs within ATM ±10 after SQL/provider preparation. A unit test verifies that these records retain canonical IST timestamp text and chronological order. The production schema migration is applied; the current ledger has zero rows because the option-candle table is empty. No production candle/job rows were changed.
- Hybrid collection now runs Dhan first and replans from SQLite before using FYERS for only still-incomplete sessions. The fallback uses actual FYERS contract symbols for requested ATM offsets, stores expiry/provider identity, and accepts a candle only when the timestamp-specific spot calculation matches the requested offset. It may leave gaps as ATM moves because FYERS does not expose a native rolling series endpoint; those candles remain unresolved. Its persisted daily quota fails fast with the next IST retry time when exhausted, so a job does not appear to hang overnight. FYERS credentials are absent in this runtime, so the fallback is code-reviewed and regression-tested but not live-provider-verified.
- Repeated the Dhan ATM-7 request three more times; each response omitted the same first three session minutes (five probes total). NSE's Tuesday weekly expiry rule, adjusted for the 10 November 2026 F&O holiday, implies the nearest weekly expiry after 5 November is 9 November. The retained Dhan master snapshot has no exact 9 November contract IDs, and FYERS is not configured.
- Streamed ZIP source errors, including administrator cancellation, are raced against finalization and propagated through a handled promise. Cancellation rejects the archive job and removes the partial ZIP without an unhandled Node error.
- After the latest backtest coverage and gap-ledger changes, the full suite passed **286/286**, `npm run lint` passed, and `npm run build` passed. These checks do not verify a full Dhan month or live FYERS fallback persisted successfully.
- Expanded the verified NSE F&O holiday/Muhurat calendar through the provider's 2021–2026 history window, including one-off closure notices. The focused session suite (8/8), full suite (286/286), lint, and production build passed after this change. Exact, effective-dated option expiry mapping remains separate work.
- Made session planning symbol-aware for SENSEX: BSE's June 2023 Bakri Id holiday shift is applied consistently in downloads, coverage audits, feasibility, retries, and backtest checks. The focused session suite now passes 10/10 and TypeScript passes; other BSE dates still need a full independent annual-circular reconciliation.
- Added a regression preventing multi-session DH-905 failures from recurring in the rolling-option gap downloader: each missing exchange session is requested separately and merged into the result. The focused integrity/feed check set passes 63/63; this verifies the request planner and persistence-facing code under mocked responses, not Dhan's live completeness.
- Kept the existing 01:00 Asia/Kolkata pruning schedule and corrected its retention scope: terminal task/job history older than 24 hours expires, while pending/running download tasks and queued/running/downloading export jobs are preserved. Isolated SQLite and schedule tests pass 2/2.
- Added effective-dated NSE index-option expiry rules to resolve Dhan rolling rows without assigning fictitious Security IDs. The concrete expiry and rule provenance flow through SQLite validated exports, coverage summaries, and exact-expiry backtest selection. MIDCPNIFTY April 2023's last old-cycle monthly expiry and weekly transition are separately covered.

| Goal | Status | Evidence / remaining work |
|---|---|---|
| 1. Establish November NIFTY integrity baseline | ✅ Audited | [`DATA_INTEGRITY_BASELINE_NIFTY_2026-11.md`](DATA_INTEGRITY_BASELINE_NIFTY_2026-11.md) includes the requested grid, SQL, per-session gaps, identity status, and terminal job result. |
| 2. Expected sessions and candles | 🟡 NSE rules covered for current API window; SENSEX/BSE partial | The NSE F&O session calendar and effective-dated expiry resolver cover 2021–2026 for NIFTY, BANKNIFTY, FINNIFTY, and MIDCPNIFTY. SENSEX uses a known BSE June 2023 holiday correction but needs a full BSE holiday/expiry calendar audit. Dates outside 2021–2026 remain unverified. |
| 3. Downloader and retries | 🟡 Code repaired; live collection pending | Per-series/session work is replayed whenever SQLite still has timestamp gaps; progress only advances after exact grid verification, and final verification leaves the job failed/retryable. A mocked regression now proves two missing sessions generate separate one-session requests, avoiding the prior multi-session DH-905 request shape. Dhan accepted ATM-7 but returned only 372/375 on the tested session. A fresh full-range job has not been run, so full-month collection remains unverified. |
| 4. SQLite reliability | 🟡 Health, retries, and retention verified; data collection empty | Both SQLite stores pass `quick_check`. The prior stale audit reader was closed and a WAL checkpoint completed without row changes. Current option-candle and gap rows are zero. Retention and gap-ledger behavior are covered in isolated tests; WAL reader/checkpoint telemetry and fresh collection remain. |
| 5. November NIFTY then BANKNIFTY | 🟡 Pending collection | The historical NIFTY job `exp_f50c78c5d12259cfd8a1e6450ec7c17d` reported 7,313 missing cells from an earlier snapshot of 279,547 rolling rows. The current option-candle table is empty, so neither the old NIFTY snapshot nor a BANKNIFTY collection is available for a fresh integrity sign-off. Exact historical expiry identity is also unverified. |
| 6. Live quote feed | 🟡 Improved; recovery checks pending | Canonical quotes now use a persistent Dhan v2 WebSocket, with IDX_I ticker mode, full packets for other instruments, reconnect backoff, per-packet timestamps, and paced REST fallback. A prior runtime check returned 10/10 tracked instruments from `dhan-websocket-v2`, connected and non-stale; simulated reconnect tests pass. The current server is up on port 3000, but this pass checked only `/api/health`, not quote freshness. Real provider disconnect/auth failures and restart recovery remain to be verified. Dhan's feed is event-based snapshots, not tick-by-tick: [official Dhan live-feed documentation](https://dhanhq.co/docs/v2/live-market-feed/). |
| 7. Admin database diagnostics | 🟡 Implemented; browser acceptance pending | The minute audit returns missing series/timestamps and persistent retry attempts/reasons. The gap ledger resolves on a genuine stored candle and reopens after scoped deletion. Validated ZIPs include supported NSE calendar-resolved rows and exclude unresolved rows. A logged-in browser workflow and provider timing telemetry remain. |
| 8. Backtest integrity | 🟡 Safeguarded; data-backed run pending | Selection requires concrete matching expiry, strike, and side; supported NSE rolling rows must have the calendar provenance tag. Unknown/unresolved rows and incomplete one-minute grids are rejected. Backtest-found eligible fixed ATM-relative gaps enter the timestamp ledger. Full database-backed run awaits collection. |
| 9. Automated and operational verification | 🟡 Code checks pass; external acceptance pending | Focused affected tests pass 65/65, `npm run lint` and `npm run build` pass. Full Dhan month completeness, FYERS fallback, live-session feed recovery, authenticated admin/browser workflow, BANKNIFTY dataset audit, and BSE annual calendar remain pending. |

> **Current progress update (30 November 2026, 17:50 IST):** the project server is running on port 3000 as requested (`/api/health` HTTP 200). Read-only SQLite checks return `quick_check=ok` for the option and export databases; option candles and the timestamp-gap ledger are still empty; downloader task history is 378 complete / 10 failed / 0 running, and export jobs are 4 cancelled / 3 complete / 1 downloaded / 5 failed / 0 active. A live quote endpoint check returned all 10 configured instruments from Dhan WebSocket; the Indian market is closed, and the feed separately reports that at least one instrument is no longer fresh. Do not interpret that as an active-session live-feed sign-off. Fixed a silent Dhan response truncation: mismatched required OHLCV array lengths now fail with each array's count. Successful parses count provider timestamps, invalid timestamp/price/volume/OHLC rows, out-of-session rows, duplicates, optional-array mismatch, normalization drops, and matching post-write SQLite rows in the series task's failure reason. Focused Dhan parser/normalizer checks pass 28/28 and `npm run lint` passes. No provider download or production database mutation was started.

## November 2026 NIFTY final reconciliation

Selection: `2026-11-02` to `2026-11-27`, weekly nearest rolling series, CE/PE, ATM ±10, 1-minute bars. The expected request grid is 18 regular sessions plus the 80-minute Muhurat session on November 8: 6,830 minutes × 42 series = 286,860 cells.

- Persisted: **279,547** valid OHLCV rows/cells.
- Still missing: **7,313** expected cells (**97.451%** grid presence).
- Invalid OHLC/volume/spot rows: **0**; IST text/epoch timestamp mismatches: **0**; SQLite `quick_check`: `ok`.
- The job returned `failed` after exact SQLite verification. Its error reports missing timestamp examples and says saved rows were retained. The database job is not currently running.
- All saved rows have `data_source='dhan-rolling'`. Dhan's rolling response provides strike and spot but no provider-supplied expired-contract ID or exact expiry. Even concrete-looking expiry labels assigned from the current instrument master are therefore **not proof** of the historical selected expiry.
- Exact-contract backtests and validated archives now exclude these rows. They remain in SQLite for analysis and later resolution. No synthetic candles were inserted.
- The row count and gap count are a snapshot; rerun the read-only audit if another retry is performed.

## Fixes made in this pass

1. Added a shared NSE session model for 2021–2026 verified full-day holidays, one-off closure notices, and Muhurat windows. The Jan 15, 2026 municipal-election closure was added after checking the later NSE F&O notice. Normal sessions expect 09:15–15:29 IST (375 minutes); special sessions use their own schedule. Unknown weekdays outside the verified calendar are not asserted open.
2. Changed download planning and coverage checks to use the explicit exchange session calendar, rather than deciding sessions from spot-cache dates. Missing ATM spot sessions are surfaced as blockers.
3. Added a 30-second timeout to Dhan JSON requests, classify timeouts as retryable, and use exponential backoff with jitter. This prevents a stuck fetch from leaving a worker waiting without a bound.
4. Rolling rows use the spot bundled with the same Dhan option candle before falling back to separately cached spot. This prevents a stale or differently sampled index spot from shifting the ATM offset.
5. Rolling API rows are now stored with an explicit `ROLLING_*` marker and generic `DHAN_ROLLING` provenance. The current instrument master can no longer turn a rolling response into a guessed historical expiry.
6. Removed the SQLite code that deleted an unresolved rolling row when a concrete-looking expiry row arrived. Both records are retained for audit.
7. Exact-contract backtests reject rolling-source and unknown-cycle rows. Missing timestamp checks continue to block simulations when any requested leg is incomplete.
8. Database archives export only valid rows with exact provider/contract identity. The manifest records how many unresolved/unverified rows were excluded; unresolved rows remain in SQLite.
9. Expanded the admin minute analyzer response to list missing series and exact minute timestamps, and to show unresolved rolling-source rows separately from absent cells.
10. Rolling download tasks only count as complete after expected SQLite timestamps are present; partial responses stay failed and eligible for retry.
11. Backtest preparation rejects gaps in the expected underlying spot-minute grid instead of deriving a reduced timeline from whatever spot rows happen to exist.
12. Streamed archive cancellation now propagates cleanly and removes the partial ZIP instead of causing an unhandled Node stream error.
13. Added symbol-aware expected-session and timestamp helpers and routed every server-side calendar consumer through them. NIFTY-family indexes remain on NSE; SENSEX applies BSE's June 2023 holiday correction. Regression coverage proves June 28 is open and June 29 is closed for SENSEX while the inverse NSE schedule remains intact.
14. Removed silent Dhan OHLCV array truncation. Required array length mismatches now fail with the provider's per-array counts. Parse and normalization diagnostics distinguish provider timestamp totals, invalid timestamp/price/volume/OHLC rows, out-of-session rows, duplicates, optional strike/spot-array shape, candles mapped to the requested offset, rows dropped for missing spot/invalid strike/offset mismatch, and matching rows visible from SQLite after write. These stage counts are attached to the failed task reason alongside exact missing IST minutes. Focused parser/normalizer checks pass 28/28 and TypeScript validation passes. This diagnoses where candles disappear; it does not recover timestamps a provider never returned.

## Prioritized remaining work

### P0: Never guess historical expiry

- Build an audited historical index-option expiry calendar by symbol, effective date and exchange holiday adjustment, with references to primary NSE/BSE circulars.
- Capture which contract-metadata snapshot and source proved each expiry; do not infer historical expiry from today's current master.
- Create a safe, reversible resolution workflow for existing rolling rows. Do not mass-update the 279,547 NIFTY rows without evidence.
- Keep unresolved rows excluded from exact-expiry backtests and validated ZIPs until the mapping is proven.

### P0: Repair missing NIFTY minutes with a real provider source

- The historical failed job reported 7,313 cells missing. Current SQLite has no option candles. A fresh request can be run from the admin page; each task will now remain incomplete if any expected timestamps fail to persist.
- Add a provider adapter that can reconcile exact missing timestamps from an eligible, configured provider. The FYERS adapter now maps ATM through ±20 using real contract history, but it is not a native rolling-series source and has not been live-verified here; it can leave minutes unresolved as ATM changes.
- For each response, persist the exact received/expected timestamp diff and provider reason. Mark each unrecoverable timestamp as explicitly unavailable rather than silently covered.
- Do not copy neighboring bars, interpolate OHLC, or treat no-trade assumptions as exchange data.
- After NIFTY repair, run the same independent audit for BANKNIFTY.

### P1: Complete the historical expected-session calendar

- Add primary-source NSE F&O holiday and special-session calendars for the full supported Dhan history range, and effective-dated expiry rules for each index.
- Keep dates unclassified when an authoritative schedule is unavailable. A weekday heuristic is not a substitute for an exchange calendar.
- Add rule/circular provenance and tests for expiry days moved by holidays.

### P1: Complete live quote stream operations

- Keep the implemented persistent Dhan v2 WebSocket as the primary canonical quote path. Dhan documents up to five connections and 5,000 instruments per connection; the app now batches subscriptions and reports per-instrument coverage.
- Exercise actual provider disconnect, auth rejection, token renewal and restart recovery; confirm the displayed reason and successful resubscription.
- Keep REST as a paced snapshot/reconciliation fallback; distinguish rate-limited, market-closed, stale, authorization and invalid-payload states.
- Verify that the admin modal, ticker and paper runtime read the same quote cache and cannot label stale prices as live.

### P1: SQLite quality and provenance

- Add checkpoint/reader telemetry and alert on recurring WAL growth. The observed stale read-only audit process was closed; the idle checkpoint has reduced the WAL to zero without changing table row counts.
- Add retrieval timestamps, provider request IDs/parameters (redacted), response status, and normalization version to provenance without rewriting existing rows.
- Define source-priority rules: invalid or lower-quality responses must not overwrite validated bars; record and inspect conflicts before promotion.
- Test simultaneous readers/writers, crash recovery, cancellation, resumptions, and idempotent gap retries on isolated databases.
- Show complete/partial/unavailable/unresolved/invalid status independently; never mark coverage complete based on a non-empty date or row count.

### P2: Admin/backtest completion

- Runtime-check the new exact-gap drilldown and validated ZIP manifest with representative data.
- Show active provider request, last successful API response, last committed DB write, rows/second, estimated remaining work and per-task retry reason.
- Include data providers, exact expiry identity, coverage percentage, missing ranges and exclusions in backtest results.
- Verify repeat runs use identical SQLite input and produce identical trades; fail before simulation when any required candle or contract identity is unresolved.

## Verification run

- Latest run after backtest option-coverage/gap-ledger changes: `npm test` **284 passed, 0 failed**; `npm run lint` and `npm run build` passed.
- `npx tsx --test src/core/dhanHistoricalOptionEngine.test.ts src/core/historicalOptionBacktest.test.ts src/core/dhanHistoricalOptionStore.test.ts src/core/dhanService.mockedApi.test.ts`: **35 passed, 0 failed**.
- `npm test`: **280 passed, 0 failed** after the retry-verification, backtest spot-grid, and streamed ZIP cancellation fixes.
- `npx tsx --test src/core/dhanLiveMarketFeed.test.ts`: **9 passed, 0 failed** after the persistent stream change.
- Live `/api/market/quotes` runtime check: **10/10** configured instruments returned with source `dhan-websocket-v2`; no REST fallback was used in that response.
- `npm run lint` (`tsc --noEmit`) and `npm run build`: passed after the latest fixes.
- Production database `quick_check`: **ok**. Candle and job row audits were read-only. The idle WAL checkpoint was the only database-file write; before/after table counts matched and no rows were deleted or rewritten.
- Runtime `/api/health`: `ok`; runtime quote endpoint: WebSocket connected, 10/10 subscribed and received, no missing symbols, non-stale.
- Not yet run: a full fresh Dhan month through the authenticated admin job, live Dhan fallback/reconnect failure simulation, BANKNIFTY audit, or a complete repaired November dataset. Do not treat this work as a complete data-download sign-off.
