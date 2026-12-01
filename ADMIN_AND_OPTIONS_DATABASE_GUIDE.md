# AlgoTrade IN Admin and Options Database Guide

**Updated:** 30 November 2026, Asia/Kolkata  
**Purpose:** Explain the admin workspace, options data collection and storage, Dhan integration, backtest path, and currently verified defects. This is a code and database snapshot; provider availability can change.

## Admin workspace map

The administrator navigation is assembled in **src/App.tsx**. Admins see:

- **Overview** — account and platform controls.
- **Options database** — option-candle calendar, health checks, gap analysis, downloads, ZIP exports, and scoped deletion.
- **Backtest** — the strategy backtest workspace with administrator date controls.
- **Data & settings** — settings plus the Market Data & Incremental Storage Engine modal.
- **Application activity** — a floating status panel available throughout the authenticated admin workspace.

### Overview page

**src/components/AdminView.tsx** contains these sections:

1. **KPI cards:** total user counts split into Free, Pro, and Elite; active and total bots; estimated subscription ARR; and a paper-entry circuit breaker. The breaker halts paper entries.
2. **Admin data-provider panel:** selects the platform market-data provider (Dhan in this build), shows live-only feed mode and credential status, and opens the full data/token hub. Execution broker credentials are a separate system.
3. **Strategy data interval diagnostics:** choose a strategy, candle interval, and history horizon; run an interval analysis or sync the local cache. Results include stored versus expected bars, likely causes, remediation, and cache range.
4. **Broker-link support requests:** inspect requests and mark them reviewed. Review does not create a broker connection or authorize orders.
5. **User accounts and plan access:** search accounts and change a trader's Free/Pro/Elite plan. Access updates immediately; no payment checkout is connected.
6. **Suggestion dispatcher:** publish a reviewed strategy idea into users' suggestion area.

The app is configured for virtual/paper operation. These admin controls do not themselves place real orders.

### Options database page

**src/components/AdminOptionsDatabase.tsx** is the admin collection and inspection surface.

- Select one of NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, or SENSEX; year/month; weekly or monthly expiry; nearest or next expiry; and ATM offsets from -10 through +10. CE and PE are both selected. The canonical saved interval is one minute.
- Select a date range on the month calendar or choose the month. Month collection is submitted as a persistent job.
- Review summary cards for row counts, complete calendar days, stored range, SQLite health, invalid rows, conflicts, sources/jobs, and unresolved rows.
- Read the coverage calendar and the minute completeness analyzer. The analyzer lists sessions, common missing minutes, partial-series candles, and exact missing side/offset timestamps. The day color is supplementary; a green series-presence cell alone does not certify every expected candle.
- **Fetch missing into database** checks current coverage and provider feasibility before creating a job.
- **Create ZIP from database** reads stored SQLite rows only; it does not contact Dhan.
- **Delete selected database data** has a confirmation and is scoped to index, dates, expiry cycle/step, offsets, and CE/PE. It deletes matching option rows and overlapping option-coverage hints; it does not clear spot caches or unrelated databases.

Weekends and listed full-day holidays are separate from missing data. The checked NSE F&O full-day holiday list currently covers 2021–2026, including subsequent one-off closure notices; Muhurat sessions from 2021 onward have their own expected timetable. Dates before 2021 or after 2026 stay unclassified rather than being assumed open. Calendar functions now route SENSEX through a BSE-specific correction for the June 2023 Bakri Id change (BSE notices 20230627-2/-4); other currently shared annual dates still use the NSE baseline and require separate verification if BSE publishes a differing notice. This session coverage does not by itself establish historical option-expiry identity. The 2026 calendar includes the later Jan 15 municipal-election closure from [NSE circular FAOP/72262](https://nsearchives.nseindia.com/content/circulars/FAOP72262.pdf).

The feasibility planner also excludes discontinued NSE weekly cycles: BANKNIFTY after 13 Nov 2024, FINNIFTY after 19 Nov 2024, and MIDCPNIFTY after 18 Nov 2024. Those final dates are from [NSE circular FAOP/64506](https://nsearchives.nseindia.com/content/circulars/FAOP64506.pdf). The weekly guard does not affect monthly collection, NIFTY weekly collection, or BSE SENSEX weekly collection.

### Data & settings modal

**src/components/DataManagerModal.tsx** has three sections:

- **Live Market Feed:** Dhan credential entry/status, handshake test and token renewal, quote refresh, feed health, and the canonical tracked-instrument table. Credentials are kept server-side and are never included in this guide.
- **On-Demand Incremental Store:** inspect local underlying candle files, preview stored candles, download a stored file, choose a symbol and daily/hourly interval, and export CSV. This cache is separate from the index-option SQLite calendar; the UI advertises a five-year daily and one-year hourly history limit.
- **Broker Connect Hub:** broker-specific connection status, supported handshake/authentication flows, and execution-broker settings. A displayed broker template or setup snippet is not evidence that a provider is configured or that live orders are enabled.

### Application activity panel

**src/components/AdminApplicationActivity.tsx** and the operational-log API show server/store availability, market-feed freshness and errors, active downloads/backtests, pending archive imports, SQLite download tasks, and recent events. The server prunes activity and terminal task/job history older than 24 hours at 01:00 Asia/Kolkata. Pending/running download tasks and queued/running/downloading export jobs are preserved. This retention task does not delete market candles or user records.

## Options collection and storage flow

**Admin selects scope → UI reads SQLite coverage → server checks provider/spot eligibility → persistent job plans missing sessions/series → provider candles are validated and normalized → SQLite stores rows → final timestamp verification reports complete or failed → admin exports stored validated rows as ZIP.**

### Fetching path

1. The page reads **GET /api/admin/market-data/dhan-options/database** for coverage, session calendar, minute audit, and database health.
2. On fetch, the browser requires a single calendar month, a verified exchange calendar for selected dates, and a matching provider-feasibility fingerprint.
3. **POST /api/admin/market-data/dhan-options/feasibility** checks spot coverage, provider eligibility, rolling/active-option probes, and request scope. **POST /api/admin/market-data/dhan-options/jobs** creates or reuses the persistent job.
4. The server loads/caches one-minute underlying spot candles. Spot timestamps are needed to calculate ATM and validate the actual strike per minute.
5. **buildDhanDownloadPlan** compares stored rows and exact expected session timestamps, then plans missing series/session chunks. Completed coverage hints are not allowed to hide timestamp gaps.
6. Dhan rolling index-option history is the primary ATM-relative source for this page. Requests carry the underlying index security ID, option type, expiry flag/step, ATM-relative strike, and one-minute interval. The current path uses one-session requests because wider date requests have produced Dhan DH-905 errors. Dhan documents ATM−10 through ATM+10 for near-expiry index options and a maximum 30-day date window; `ATM-7` is valid syntax, but a successful ATM probe does not prove every selected offset/date is accepted or complete. The app's 220 ms request queue is within Dhan's published 5 Data API requests per second limit. [Dhan expired options API](https://dhanhq.co/docs/v2/expired-options-data/) · [Dhan API rate limits](https://dhan.co/support/platforms/dhanhq-api/what-are-the-api-rate-limits-for-dhan/)
7. Response candles are checked, paired with spot, assigned side/strike/offset/time/source metadata, and written in SQLite batches. Required timestamp/OHLCV arrays must have exactly matching lengths; malformed alignment is rejected instead of truncating to the shortest array. Nonpositive/nonfinite OHLC, invalid volume, and inconsistent OHLC are rejected and counted separately. Each batch tracks provider timestamp count, parsed/invalid rows, out-of-session rows, duplicates, optional strike/spot array alignment, normalized rows, drops for missing spot/invalid strike/wrong ATM offset, and matching rows visible after the SQLite write. The failed task reason includes these stage counts plus exact missing IST timestamps, so an admin can distinguish a Dhan omission from a parse, mapping, or persistence loss. The system does not interpolate or fabricate candles. SQLite upserts are idempotent, and the insert-only download path does not overwrite an existing candle with a later response.
8. Each rolling-series task re-reads SQLite and verifies its expected session timestamps before being marked complete. A partial provider response becomes a failed/retryable task. On resume, a task still present in the SQL-derived missing-work plan runs again even if an earlier run had marked that task complete. The job also performs final range verification. HTTP 200, attempted task count, row count, or a green calendar cell is not proof of completeness. A failed check retains rows that were successfully saved.

9. Final collection verification writes each absent rolling-series minute to the persistent `dhan_historical_option_gaps` ledger with cycle, nearest/next step, side, ATM offset, IST timestamp, attempt count, job ID, and latest provider/task reason. Backtest preparation now does the same after its SQLite/provider preparation for fixed ATM-relative CE/PE legs within ATM ±10. It records only the exact one-minute timestamps still absent from the selected series; it does not manufacture candles. This is a rolling-series gap record, not proof of a concrete option expiry. A real candle for that exact rolling-series minute resolves the entry; deleting the candle reopens it. Dynamic premium/delta and exact-price selections do not map to a fixed rolling offset and are not written to this series ledger. The calendar analyzer shows recorded attempts and reasons beside missing timestamps.

### Rolling expiry identity

Dhan's rolling response provides the candle timestamp, strike, and spot but not an expired contract Security ID or explicit expiry date. For NSE index products **NIFTY, BANKNIFTY, FINNIFTY, and MIDCPNIFTY**, the app now derives the weekly/monthly expiry from the effective-dated NSE expiry rules and verified NSE session/holiday calendar (2021–2026). It persists the concrete date and a `NSE_RULES_V1` provenance tag with each Dhan rolling row. The resolver handles the documented product weekday changes, holiday shifts, and discontinued weekly series; it fails closed outside the verified calendar, for unsupported products, or when the requested expiry step does not exist. MIDCPNIFTY's April/August 2023 transitions have explicit boundary cases.

This creates a usable **expiry/strike/side identity**, but it does not manufacture a historical Security ID or prove Dhan's internal rolling selection independently for every past session. SENSEX/BSE rolling rows remain unresolved by this NSE resolver. Contract-master snapshots or provider confirmation are still needed for a Security-ID-level audit. The rule changes are based on primary NSE notices: [FAOP/56128](https://nsearchives.nseindia.com/content/circulars/FAOP56128.pdf), [FAOP/57538](https://nsearchives.nseindia.com/content/circulars/FAOP57538.pdf), [FAOP/57540](https://nsearchives.nseindia.com/content/circulars/FAOP57540.pdf), [FAOP/60011](https://nsearchives.nseindia.com/content/circulars/FAOP60011.pdf), [FAOP/64506](https://nsearchives.nseindia.com/content/circulars/FAOP64506.pdf), [FAOP/65336](https://nsearchives.nseindia.com/content/circulars/FAOP65336.pdf), and [FAOP/68747](https://nsearchives.nseindia.com/content/circulars/FAOP68747.pdf).

When FYERS is configured, hybrid jobs make a second pass against only the series/sessions still missing after Dhan. The fallback uses actual FYERS expired contract symbols, stores their expiry and provider identity, and accepts a candle only when its timestamp-specific spot calculation matches the requested ATM offset. Results are filtered to the missing sessions and checked against the expected grid before a task can complete. FYERS' contract endpoint is not a native rolling series endpoint, so it may leave gaps as ATM moves; those minutes remain unresolved instead of being relabeled to another strike. FYERS expired-history quota is persisted; when the local daily allowance is exhausted, tasks fail with the next IST retry time instead of holding a worker open until midnight. The app defaults to the documented Standard-plan allowance unless `FYERS_EXPIRED_FNO_DAILY_LIMIT` is set for a different eligible plan; local tracking cannot include requests made outside this application. [FYERS plan limits](https://fyers.in/api-docs/v3/getting-started/plans-and-limits/). No live FYERS fallback was verified in the current runtime because FYERS is not configured.

The rolling-history API accepts calendar dates rather than intraday minute boundaries. If only one minute is missing, the server must request that missing series/session from Dhan; the provider may return the whole session. SQLite uses insert-only writes for this repair path, so existing candle values are retained and only absent identities are added. It does not fetch the full selected month again when only a few sessions/series are incomplete.

Dhan historical option data and live quotes are different APIs. The historical request path uses Dhan's option-history service; the live path uses Dhan's streaming service.
Provider references: [Dhan Expired Options Data API](https://dhanhq.co/docs/v2/expired-options-data/) and [Dhan Live Market Feed API](https://dhanhq.co/docs/v2/live-market-feed/).

### Database-only archive and scoped deletion

- **POST /api/admin/market-data/dhan-options/archive** starts a ZIP job. The stream reads stored SQLite data; it never fetches Dhan data.
- The ZIP manifest reports dataset scope, source/identity information, and excluded unresolved rows. Validated exports include sound OHLCV rows with an exact expiry/strike/side mapping from a Security ID or the tagged NSE calendar resolver; unresolved rolling rows are excluded.
- **DELETE /api/admin/market-data/dhan-options/database** removes only the confirmed selection and reopens matching gap-ledger entries for recollection. **Do not delete SQLite WAL/SHM sidecars manually.** The options database is currently in WAL mode.

### Server routes and stores

| Route or store | Role |
|---|---|
| **GET /api/admin/market-data/dhan-options/database** | Calendar, series coverage, minute audit, and SQLite diagnostics. |
| **POST .../feasibility** | Provider checks and request fingerprint. |
| **POST .../jobs** | Persistent download/repair job creation. |
| **POST .../archive** | Database-only ZIP job. |
| **GET /api/admin/market-data/export-jobs/:id** | Job progress and terminal result. |
| **POST /api/admin/market-data/export-jobs/:id/cancel or resume** | Job control. |
| **GET /api/admin/market-data/export-jobs/:id/download** | Finished ZIP download. |
| **GET /api/admin/operational-log** | Admin server, feed, database-task, and recent-activity status. |
| **GET /api/admin/data-diagnostics** | Strategy interval diagnostics. |
| **data/dhan_historical_options.sqlite** | Normalized option rows, contract snapshots, coverage hints, provider conflicts, downloader task state, and the timestamp-gap ledger. |
| **dhan_historical_option_gaps table** | Per-timestamp retry history and resolution state for rolling series; it does not claim an exact expiry identity. |
| **data/admin_export_jobs.sqlite** | Persistent admin download/archive job parameters and status. |
| **data/fno_market.sqlite** | Shared F&O time-series cache used by backtest data preparation. |
| **data/market_cache/*.json** | Underlying candle files used for spot/ATM references and incremental history. |
| **Other *_store databases** | Separate auth, credentials, paper trading, workspace, archive/import, and activity stores. |

The option candle primary identity includes underlying, expiry date, side, strike, interval, timestamp, and expiry cycle. Additional fields include expiry step, ATM offset, spot, provider source, provider contract ID, and job ID. Conflicting provider OHLC is recorded in a conflict table rather than silently considered identical.

## Dhan live-feed path

Canonical quotes use a persistent Dhan v2 WebSocket. Index instruments subscribe in ticker mode; the other tracked instruments use full quote packets. The server retains per-instrument receipt timestamps, reconnects with backoff, and uses paced REST snapshots as fallback. Feed connection and quote freshness are distinct statuses. Dhan's WebSocket sends event-based market snapshots and should not be called tick-by-tick.

A historical live-session runtime check on 30 November 2026 returned **10/10** configured instruments from **dhan-websocket-v2**, connected with no missing symbols or stale quotes at that check. The latest server check was after market hours and is not evidence of current live-session freshness. Historical REST failures and live WebSocket state are reported separately.

## Backtest data path and safeguards

A user or admin backtest asks the server to prepare historical data. The server reads/stores canonical one-minute data in SQLite, checks exact option strike/expiry identity, fills eligible missing data before simulation, and rejects missing option timestamps. A separate rolling cache without provider-proven expiry identity does not count as a covered backtest bar. Requested intervals such as 3m or 15m are aggregated from one-minute candles; additional downloaded intervals are not needed. Strategy simulation runs in a browser worker after server-side SQL preparation.

Unresolved Dhan rolling rows are retained for diagnostics but excluded from exact-expiry backtests and validated archives. NSE rolling rows tagged with the verified calendar mapping can be used with their resolved expiry date; they still have no historical Security ID. No synthetic candles are created.

A new safeguard now compares underlying candles against the exchange's expected one-minute session grid before option preparation. It rejects unknown session-calendar dates and reports missing spot timestamps instead of deriving the expected backtest timeline only from whatever spot rows happened to arrive.

## Current verified condition (latest recheck: 30 November 2026, 18:30 IST)

**Latest continuation (18:30 IST):** effective-dated NSE expiry rules now attach a concrete expiry and `NSE_RULES_V1` provenance to supported rolling rows; tests cover the resolver through SQLite validated exports and backtest selection. The mapping does not assign historical Security IDs, and BSE/SENSEX remains outside its expiry scope. Focused expiry/planner/normalizer/store/archive/backtest checks pass 65/65; TypeScript lint and the production build pass. A read-only DB check found `quick_check=ok` in both databases, 0 option candles, 0 gap rows, 378 complete / 10 failed / 0 active option tasks, and 4 cancelled / 3 complete / 1 downloaded / 5 failed / 0 active export jobs. Old terminal tasks, provider-probe records, archive jobs, and activity events past 24 hours: 0. Port 3000 remains live and `/api/health` returns HTTP 200. No provider job or production candle mutation was started.

**Latest recheck (30 November 2026, 17:50 IST):** port 3000 is listening and `/api/health` returns HTTP 200. The quote route returned all 10 instruments with `source=dhan-websocket-v2`; the Indian market was closed, and strict stream freshness marked at least one instrument stale even though the endpoint's off-hours freshness window accepted its cached snapshot. This is not a live-session feed verification. Both SQLite databases pass `quick_check`; current option-candle and timestamp-gap counts are 0, option download tasks are 378 complete / 10 failed / 0 running, and export jobs are 4 cancelled / 3 complete / 1 downloaded / 5 failed / 0 active. The focused parser/normalizer set passes 28/28 and `npm run lint` passes. No Dhan collection request or production candle mutation was made in this check.

**Resumed-goal recheck (30 November 2026, 16:40 IST):** read-only SQLite checks still return `quick_check=ok`, zero option candle rows, zero gap-ledger rows, 378 complete/10 failed/0 running download-task records, and 4 cancelled/3 complete/1 downloaded/5 failed export jobs. Ports 3000, 4173, and 5173 have no project listeners. This follow-up started no Dhan/FYERS requests and did not mutate database rows.

**Downloader regression check (30 November 2026, 16:50 IST):** a mocked API test now asserts that a two-session missing range is split into one rolling-option request per session and that the exclusive next-day end date and returned candle dates are preserved. The focused Dhan, option-store, backtest, calendar, and feed checks pass 63/63; lint and production build pass. No live provider request was made, and the option database remains empty.

**Server status (30 November 2026, 16:53 IST):** the project development server is running on port 3000 as requested. `GET /api/health` returned HTTP 200 (`status=ok`). Startup did not change candle or job records.

**Retention check (30 November 2026, 17:07 IST):** the existing server startup hook prunes immediately, then schedules the next run for 01:00 Asia/Kolkata. Pruning now retains pending/running download tasks and queued/running/downloading export jobs even when their update time is older than 24 hours; terminal history remains subject to the 24-hour limit. The isolated behavior and timer checks pass 2/2.

**Current recheck (30 November 2026, 17:22 IST):** read-only checks confirm `quick_check=ok` for `dhan_historical_options.sqlite` and `admin_export_jobs.sqlite`. The option-candle and timestamp-gap tables each contain zero rows. Download-task history is 378 complete and 10 failed, with no active task; export history is 4 cancelled, 3 complete, 1 downloaded, and 5 failed, with no active job. `GET /api/health` on port 3000 returns HTTP 200 (`status=ok`); the development server is being kept running. Health does not confirm current quote freshness. No provider request or database mutation was made.

**Weekly expiry guard:** feasibility, calendar coverage, and download planning now reject post-discontinuation NSE weekly BANKNIFTY/FINNIFTY/MIDCPNIFTY sessions instead of queuing requests for contracts that no longer exist. The final expiry dates and planner behavior are covered by focused regression tests. Latest relevant checks: feasibility/history/provider **28/28**, retention **2/2**, lint and build passed. These checks verify application code, not provider completeness.

Latest follow-up was read-only: `dhan_historical_option_candles` and `dhan_historical_option_gaps` both contain zero rows; `PRAGMA quick_check` returns `ok`; option download tasks total 378 complete, 10 failed, and 0 running; archive jobs total 4 cancelled, 3 complete, 1 downloaded, and 5 failed, with no queued/running jobs. The latest November job remains failed with its earlier 7,313-gap report. A project server was listening on port 3000 during the 15:54 inspection, but the SQLite job stores showed no active download or archive job. The server and its launcher were stopped after verification; ports 3000, 4173, and 5173 are clear. The final check after build/tests still found zero option candles, zero gap rows, and `quick_check=ok`. The WAL files are 0 bytes; each database's 32 KB SHM sidecar is SQLite-managed and was left untouched. This supersedes the 14:53 row-count snapshot below. No candle/job rows were changed.

Verification after the NSE calendar expansion: **286/286 tests passed**, `npm run lint` passed, and `npm run build` passed. This verifies the checked code paths and build, not live-provider collection or complete option history.

The current database recheck was read-only. A standalone request without loading the project .env made one invalid-token diagnostic and appended a provider-probe log row. Subsequent requests loaded the same .env as the server and used an in-memory callback, so they wrote no option-candle rows. Tests used isolated fixtures. After stopping the project server and clearing a stale read-only audit process, a writable WAL `TRUNCATE` checkpoint completed with `busy=0`; all `dhan_%` table row counts were unchanged, `quick_check` remained `ok`, and the 1.118 GB WAL fell to 0 bytes. No rows were removed by the checkpoint. **The later 16:53 server update superseded the stopped-server state; the development server is currently running on port 3000.**

- **SQLite quick_check (14:53 IST):** ok; the option-candle table has zero rows, the gap ledger has zero rows, and the options WAL sidecar is 0 bytes. The task table has 378 historical `complete`, 10 `failed`, and no `running` tasks. The export-job store has 4 `cancelled`, 3 `complete`, 1 `downloaded`, and 5 `failed` jobs, with no queued/running exports.
- **Option-candle table:** no rows were returned for any underlying/interval in **data/dhan_historical_options.sqlite**. An earlier November audit had 279,547 rows, but those rows are no longer present in the current database. The read-only check cannot establish when or by whom they were removed. No attempt was made to restore or rewrite data.
- **Jobs:** latest November NIFTY job **exp_f50c78c5d12259cfd8a1e6450ec7c17d** is **failed**, 42/42 planned series tasks, after final verification found 7,313 expected cells missing across 19 sessions. There are currently **zero queued/running export jobs**. Those historical task statuses do not prove that rows remain in today's empty candle table.
- **Provider fallback:** **isFyersConfigured() returned false**. Existing FYERS expired-contract integration cannot be used until valid FYERS credentials are configured. Official FYERS documentation describes expiry-date discovery, exact expired contract lookup, and expired-contract candle history: [FYERS Expired F&O APIs](https://fyers.in/api-docs/v3/api/market-data/expired-fo-data/). Its documented plan limits also vary, including a 10-request/day intraday limit on Standard plans: [FYERS plans and limits](https://fyers.in/api-docs/v3/getting-started/plans-and-limits/).
- **Historical data quality:** the previous November Dhan job contained real gaps and unresolved rolling expiry identity. Dhan's rolling response does not itself provide a historical Security ID or expiry date; the NSE resolver now supplies a rule-derived date for supported products/sessions, but it is not an independent provider-ID audit. The prior job failure remains valid evidence; the current empty database means those earlier row counts must not be treated as current.
- **Single-series provider checks:** using the project .env, NIFTY weekly-nearest CE ATM-10 on 2026-11-02 returned 375/375 timestamps and passed the in-memory normalizer. Five in-memory CE ATM-7 requests for 2026-11-05 were accepted by Dhan but returned 372/375, omitting 09:15, 09:16, and 09:17 each time. No option candle was stored by those probes. This shows the rolling endpoint can return an incomplete successful response; it does not verify a full admin job, all 42 series, all dates, or historical expiry identity.
- **Contract snapshot availability and expiry calendar:** NSE's index expiry weekday changed to Tuesday from September 2025, subject to exchange holidays. Since 10 November 2026 is an NSE F&O holiday, the nearest NIFTY weekly expiry after 5 November is inferred to be Monday 9 November. This follows the published NSE rule and holiday calendar; it is not an expiry identity supplied by the tested Dhan rolling response. Retained Dhan master snapshots contain no NIFTY option contracts expiring 9 November, so they cannot provide exact security IDs to repair those opening minutes. [NSE equity-derivatives contract specifications](https://betanseapi.nseindia.com/static/products-services/equity-derivatives-contract-specifications) · [NSE 2026 F&O holiday calendar](https://nsearchives.nseindia.com/content/circulars/CMPT71923.pdf). FYERS is not configured (`isFyersConfigured() === false`); although the adapter now supports ATM through ATM ±20, account eligibility and fallback behavior remain unverified.
- **WAL:** an earlier diagnostic left a Python read-only SQLite connection open. It blocked the first writable checkpoint (`busy=1`, 0 frames checkpointed). After identifying and closing that stale audit process, `PRAGMA wal_checkpoint(TRUNCATE)` completed while idle (`busy=0`); all table row counts were identical before/after, `quick_check` passed, and the 1.118 GB WAL was reduced to 0 bytes. The SHM sidecar remains SQLite-managed; it was not manually deleted.
- **Live quotes:** a runtime check at approximately 14:46 IST returned 10/10 fresh instruments from `dhan-websocket-v2`, with connected feed state, no missing symbols, and no quote error. The project server was stopped after that check; a healthy result at that time does not guarantee future provider availability.

## Known remaining defects

1. **The option-candle database is empty.** Current `quick_check` is healthy, but no complete dataset is available until a new collection succeeds and every expected minute/series is verified. Existing rows were preserved by this pass.
2. **Dhan has returned incomplete successful responses.** Five probes for NIFTY weekly ATM-7 on 5 November 2026 each returned 372/375 timestamps, omitting 09:15–09:17. The downloader now reports parser, mapping, and post-write row counts and retries only missing SQL series/sessions; a fresh end-to-end collection has not yet proved those three minutes recoverable. The app cannot create valid market candles if every configured source omits them.
3. **2017 is outside Dhan's documented rolling-history window.** At the 30 November 2026 audit, Dhan documents the most recent five years; collecting from 2017 requires another eligible provider or an independently sourced archive. FYERS is not configured, and its account eligibility/quotas are not verified here.
4. **Expiry identity is improved but not fully provider-proven.** NSE rolling rows now receive an effective-dated NSE calendar expiry for supported symbols and dates, and are eligible for exact-expiry selection/validated export. The row still has no historical Security ID, and the mapping has not been reconciled against a complete archived contract master. SENSEX/BSE remains outside this resolver.
5. **Exchange calendar verification is incomplete for BSE.** SENSEX applies the known June 2023 BSE holiday correction; the remaining yearly BSE holidays/special sessions need independent reconciliation before claiming a fully verified SENSEX session grid.
6. **Live feed must be checked during market hours.** The persistent WebSocket, reconnect backoff, stream freshness checks, and rate-limited REST fallback are implemented and tested. The latest runtime health check was after hours, so it does not prove current-session freshness or recovery from a real authorization/network outage.
7. **Authenticated admin workflow is not re-run in a browser in this pass.** The page, calendar diagnostics, minute analyzer, scoped deletion, and database-only ZIP path are implemented; route logic and focused persistence/export behavior are covered, but a logged-in visual end-to-end check remains.
8. **WAL checkpoint monitoring can improve.** A stale audit reader previously blocked checkpointing; after that reader closed, the checkpoint completed without changing rows. WAL/SHM files remain SQLite-managed and must not be manually deleted.

## Relevant source files

- Admin routing and navigation: **src/App.tsx**
- Admin overview: **src/components/AdminView.tsx**
- Options database: **src/components/AdminOptionsDatabase.tsx**
- Activity panel: **src/components/AdminApplicationActivity.tsx**
- Feed, history, and broker hub: **src/components/DataManagerModal.tsx**
- API orchestration: **server.ts**
- Dhan API and quote services: **src/core/dhanService.ts**, **src/core/dhanLiveMarketFeed.ts**
- Option row normalization and SQLite: **src/core/dhanHistoricalOptionEngine.ts**, **src/core/dhanHistoricalOptionStore.ts**
- Persistent admin jobs: **src/core/adminExportJobStore.ts**
- Backtest option selection: **src/core/historicalOptionBacktest.ts**
- Session calendar: **src/core/nseTradingSessions.ts**, **src/core/nseTradingHolidays.ts** (includes symbol-aware SENSEX routing and the known June 2023 BSE date revision)
- 24-hour retention: **src/core/operationalLogRetention.ts**
- Historical remediation and gap report: **PROJECT_ISSUES_AND_REMEDIATION.md**, **DATA_INTEGRITY_BASELINE_NIFTY_2026-11.md**

