# Historical data integrity baseline: NIFTY, November 2026

**Read-only SQLite snapshot:** 2026-11-30 11:42:46 IST. The database was being written by an active repair job; figures can change. No rows were modified for this report.

> **Historical snapshot notice (30 November 2026, approximately 13:00 IST):** the repair subsequently ended as `failed` after final verification, with 7,313 requested cells reported absent. A later read-only inspection found the current option-candle table empty across all symbols and intervals (`quick_check` still `ok`), so the row counts and gap breakdown below describe the earlier database state only. There are no active export jobs now. The read-only inspection cannot establish when or by whom the rows were removed; no data was restored as part of this audit update. See [the current admin/database guide](ADMIN_AND_OPTIONS_DATABASE_GUIDE.md) for the present state.

## Scope and expected model

- Symbol: `NIFTY`; dates: `2026-11-02` through `2026-11-27`; interval `1m`.
- Weekly nearest expiry (`expiryStep=0`); CE and PE; offsets ATM-10 through ATM+10: 42 requested series.
- NSE 2026 calendar in this project: 18 regular sessions; 10 and 24 November full-day holidays; 8 November Muhurat F&O session 14:20-15:39 IST (80 slots).
- Expected grid: `(18 x 375 + 80) x 42 = 286,860` series/minute cells. This is the requested-series grid, not proof every strike traded each minute.
- Exchange sources: [NSE F&O Muhurat circular 142/2026](https://archives.nseindia.com/content/circulars/FAOP76940.pdf), [NSE 2026 trading holidays](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf).

## Current snapshot

| Measure | Value |
|---|---:|
| Expected sessions | 19 total: 18 regular, 1 special |
| Expected candles per series | 6,830 |
| Expected series/minute cells | 286,860 |
| Stored rows in requested scope | 278,444 |
| Present requested cells (unique time/side/offset) | 278,444 |
| Missing requested cells | 8,416 |
| Grid coverage | 97.066% |
| Common missing timestamps (no requested series present) | 150 |
| Partial timestamps (some, not all series present) | 1,177 |
| Missing series candles within partial timestamps | 2,116 |
| Invalid OHLC/volume/spot rows | 0 |
| Timestamp/time mismatches (IST) | 0 |
| Duplicate logical time/side/offset/cycle/step groups | 0 |
| Conflict-history rows in range | 0 |
| Rows from Dhan rolling API without provider-proven exact expiry | 278,444 (100%) |
| SQLite `quick_check` | `ok` |

The job is still running. Progress uses completed series tasks, while rows are saved incrementally inside a task. A flat task count therefore does not prove the worker is hung; row count and task timestamps must be checked together.

## Rows by expiry label

| Stored expiry | Rows |
|---|---:|
| `2026-12-01` | 138,294 |
| `ROLLING_WEEKLY_0` | 140,150 |

A `ROLLING_*` expiry is not an actual expiry date. More importantly, a concrete date assigned to a `dhan-rolling` response from the current contract master is also not provider-proven: the rolling endpoint response does not include the actual expiry. Do not relabel these rows without trustworthy historical contract history. All rows in this scope came from `dhan-rolling`, so all are unresolved for exact-contract use. The exact-contract backtest and validated ZIP paths now reject them; rows remain stored for diagnosis and future mapping.

## Per-session audit

| Date | Session | Expected cells | Present cells | Missing cells | Common missing minutes | Partial minutes |
|---|---|---:|---:|---:|---:|---:|
| 2026-11-02 | regular (375 min) | 15,750 | 15,371 | 379 | 9 | 1 |
| 2026-11-03 | regular (375 min) | 15,750 | 15,412 | 338 | 8 | 2 |
| 2026-11-04 | regular (375 min) | 15,750 | 15,621 | 129 | 3 | 3 |
| 2026-11-05 | regular (375 min) | 15,750 | 15,330 | 420 | 10 | 0 |
| 2026-11-06 | regular (375 min) | 15,750 | 15,204 | 546 | 13 | 0 |
| 2026-11-08 | special (80 min) | 3,360 | 1,808 | 1,552 | 13 | 67 |
| 2026-11-09 | regular (375 min) | 15,750 | 15,288 | 462 | 11 | 0 |
| 2026-11-11 | regular (375 min) | 15,750 | 15,288 | 462 | 11 | 0 |
| 2026-11-12 | regular (375 min) | 15,750 | 15,330 | 420 | 10 | 0 |
| 2026-11-13 | regular (375 min) | 15,750 | 15,498 | 252 | 6 | 0 |
| 2026-11-16 | regular (375 min) | 15,750 | 15,582 | 168 | 4 | 0 |
| 2026-11-17 | regular (375 min) | 15,750 | 15,624 | 126 | 3 | 0 |
| 2026-11-18 | regular (375 min) | 15,750 | 15,624 | 126 | 3 | 0 |
| 2026-11-19 | regular (375 min) | 15,750 | 15,246 | 504 | 12 | 0 |
| 2026-11-20 | regular (375 min) | 15,750 | 15,624 | 126 | 3 | 0 |
| 2026-11-23 | regular (375 min) | 15,750 | 15,371 | 379 | 9 | 1 |
| 2026-11-25 | regular (375 min) | 15,750 | 14,965 | 785 | 10 | 365 |
| 2026-11-26 | regular (375 min) | 15,750 | 15,293 | 457 | 2 | 373 |
| 2026-11-27 | regular (375 min) | 15,750 | 14,965 | 785 | 10 | 365 |

## Active repair job

- ID: `exp_f50c78c5d12259cfd8a1e6450ec7c17d`
- Status: `running`; phase: `Saving normalized option candles`.
- Task progress: 42/42 series tasks; last update 2026-11-30 11:42:36 IST.
- Last persisted error: `none`.
- Provider source in the selected rows: `dhan-rolling` 278,444.

## Root causes confirmed from implementation

1. Session planning used spot dates, so a missing spot session could vanish from the expected calendar. A separate NSE calendar/session table is now used for 2024-2026 and the Muhurat exception. Older calendars remain unverified; jobs are blocked rather than assuming every weekday was open.
2. Dhan rolling history does not include a concrete expired option Security ID/expiry in the normalized response. The current instrument master cannot prove old expiries, leaving `ROLLING_*` rows or uncertain concrete labels.
3. Provider calls previously had no network timeout; a request could leave a task marked running indefinitely. A 30-second timeout, retryable timeout classification, and jittered backoff have been added.
4. When a concrete expiry arrived, SQLite previously deleted a matching `ROLLING_*` row. This silent deletion is removed; both identities remain for audit.
5. Backtest selection previously allowed rolling markers as an exception to exact-expiry checks. Exact-contract backtests now reject rolling and unknown-cycle rows.
6. Calendar progress is series-task progress, not candle completeness. Completion must still be checked against the exact expected grid and unresolved expiry identities.

## Verification

- Read-only audit only; DB `quick_check` returned `ok`.
- Targeted regression tests: 24 passed, 0 failed across the Dhan service, option store, and historical-option backtest modules.
- `npm run lint` passed (`tsc --noEmit`).
- The November job was active during the audit; no final repair claim is made. BANKNIFTY repair, data fallback, exact missing-series UI drilldown, live persistent feed lifecycle, and full month completion audit remain pending.

## Reproducible SQL

Use a read-only SQLite connection. The expected schedule values and offsets below define the same grid. The result changes as the active writer adds rows.

```sql
SELECT expiry_date, data_source,
       SUM(CASE WHEN expiry_date LIKE 'ROLLING_%' OR expiry_cycle='UNKNOWN' THEN 1 ELSE 0 END) AS unresolved,
       COUNT(*) AS rows
FROM dhan_historical_option_candles
WHERE underlying='NIFTY' AND interval='1m'
  AND substr(time,1,10) BETWEEN '2026-11-02' AND '2026-11-27'
  AND expiry_cycle='WEEKLY' AND expiry_step=0
  AND atm_offset BETWEEN -10 AND 10 AND option_type IN ('CE','PE')
GROUP BY expiry_date, data_source ORDER BY expiry_date;
```

## Code references

- Session calendar: `src/core/nseTradingSessions.ts`, `src/core/nseTradingHolidays.ts`.
- Planner and admin coverage route: `server.ts`.
- Dhan request timeouts and rolling history: `src/core/dhanService.ts`.
- Row normalization/store: `src/core/dhanHistoricalOptionEngine.ts`, `src/core/dhanHistoricalOptionStore.ts`.
- Exact-contract backtest filtering: `src/core/historicalOptionBacktest.ts`.



## Final job reconciliation (30 November 2026, 11:54 IST)

The active November repair later reached 42/42 series tasks and then failed its persisted-candle verification, as intended for an incomplete provider result. The server did not mark the data complete just because every task returned. A fresh read-only SQLite reconciliation found:

- **279,547** valid stored one-minute rows/cells in the selected grid; **7,313** of **286,860** requested cells remain absent (**97.451%** grid presence).
- **0** invalid OHLC/volume/spot rows and **0** IST text/epoch timestamp mismatches; SQLite `quick_check` returned `ok`.
- All **279,547** rows are from `dhan-rolling`; their actual expiry identities are unverified, including rows with concrete-looking dates. Therefore **zero** are eligible for exact-contract backtests or validated ZIP archives until expiry history is resolved.
- The terminal job error names the 7,313 missing cells and representative exact timestamps, and says saved rows remain in SQLite. The job is failed, not running.
- The final audit's missing-cell count equals `286,860 - 279,547`. The calendar/API minute drilldown now supplies each missing side/offset and minute.

This establishes a definite blocker: the configured Dhan rolling endpoint returned incomplete timestamps for the repeated session-level requests, and this account/job had no enabled fallback provider. A retry can request only incomplete series/session chunks, but repeating the same provider response cannot guarantee those minutes. No candle has been fabricated. BANKNIFTY has not been repaired.

## Integrity repair follow-up (1 December 2026)

The November range was reconciled again after correcting two normalization defects. Scope is 2026-11-02 through 2026-11-30, NIFTY weekly nearest expiry, 21 offsets (`ATM-10` through `ATM+10`), CE and PE, including the 80-minute Muhurat session. The expected grid is 7,205 session minutes and 302,610 series candles.

- SQLite contains **302,475 of 302,610** expected cells; **135 cells across 12 minute marks** remain absent (99.955% present).
- The minute analyzer shows 3 common gaps on Nov 5 (all 42 series absent at 09:15–09:17) and 9 single-series gaps on Nov 2, 3, 4, 8, and 23.
- The previous half-strike rounding assigned ties to the higher ATM strike; Dhan assigns an exact half-step tie to the lower strike. This had dropped 126 cells at three all-series minutes (Nov 12 09:29, Nov 16 11:14, and Nov 19 09:43). The shared `dhanAtmStrike` rule now applies to request planning, ingestion, feasibility checks, and backtest selection.
- The session parser and server-side backtest/history filters now use the published session window for the selected index. They retain the full Nov 8 Muhurat range, 14:20–15:39, and the spot-history request ends at 15:40 (exclusive).
- Exact unresolved cells: Nov 2 PE+10 09:15 and PE+9 09:16; Nov 3 PE+10 09:15–09:16; Nov 4 PE+10 09:16, 09:17, and 09:27; Nov 5 all 42 CE/PE offsets at 09:15, 09:16, and 09:17; Nov 8 PE+9 14:20; Nov 23 PE+9 09:15.
- The gap ledger contains all 135 current unresolved timestamps; after another retry, entries record 3–5 provider attempts (671 attempts total). Missing-session verification re-requests only incomplete series/session pairs; a session coverage marker alone cannot satisfy the expected timestamp grid.
- Read-only validation reports SQLite `quick_check=ok`, no invalid OHLCV/spot rows, no timestamp-text/epoch mismatch, no offset-to-spot mismatch, no extra out-of-session rows, and no stored-value conflicts.

### Dhan retrieval boundary

Fresh requests for each remaining gap did not return the target timestamp. On Nov 5, independent requests for CE ATM and PE ATM+10 each returned 372 regular-session candles starting at 09:18; an earlier PE ATM+3 request showed the same boundary. Requests widened across multiple dates were rejected by Dhan with `DH-905`. For the Nov 23 PE ATM+9 gap, the individual-contract endpoint had an exact master contract and returned 166 rows starting at 12:44, with no 09:15 row. Other target dates do not have corresponding older individual-contract IDs in the saved master.

Local-source checks found no alternate candles: `historical_options.sqlite` has no imported rows, Fyers is not configured, the saved Dhan master has no November expiries except the Nov 23 contract, and the two existing export ZIPs fail ZIP central-directory validation. The 22 rows in `fno_market.sqlite` were uniquely tagged mocked-test rows; they were removed and the test now writes to a temporary data directory.

### Provider escalation text

No support request was sent. This can be copied to Dhan with account identifiers added by the account owner:

> Please investigate missing minute timestamps from `POST /v2/charts/rollingoption` for NIFTY index options. A valid single-session request with `exchangeSegment=NSE_FNO`, `securityId=13`, `instrument=OPTIDX`, `interval=1`, `expiryFlag=WEEK`, `expiryCode=1`, and `toDate` set to the following day returns HTTP 200 but omits target candles. On 2026-11-05, CE ATM, PE ATM+10, and other tested rolling series begin at 09:18 and return 372 of the 375 expected session minutes, leaving 09:15–09:17 absent. Other one-off omissions are Nov 2 PE ATM+10 09:15 / PE ATM+9 09:16; Nov 3 PE ATM+10 09:15–09:16; Nov 4 PE ATM+10 09:16, 09:17, 09:27; Nov 8 PE ATM+9 14:20 (Muhurat session); and Nov 23 PE ATM+9 09:15. Please confirm whether these timestamps were not generated because no contract trades occurred, or whether the historical rolling dataset is incomplete, and provide the genuine OHLCV bars if available. Requests spanning multiple dates were rejected with DH-905 despite the documentation's 30-day limit; please confirm the accepted multi-day request format.

Dhan documents rolling expired options as minute-level data for up to five years, with requests of up to 30 days and an exclusive `toDate`; its individual intraday endpoint is documented for active instruments. These responses do not contain the 135 target candles for this account, even after targeted re-requests. Do not fill the minutes with carried-forward or synthetic OHLCV. To reach zero missing candles, obtain genuine source data for those timestamps from Dhan support or another licensed provider, then import it and re-run the same exact-grid audit. See [Dhan expired options documentation](https://dhanhq.co/docs/v2/expired-options-data/) and [Dhan intraday historical data documentation](https://dhanhq.co/docs/v2/historical-data/).

The administrator calendar should show the current provider gaps as 3 common missing minutes on Nov 5 plus the 9 per-series misses above, rather than marking those sessions complete. The latest job finished with those gaps unresolved and no download task is currently running. Export activity now reports candle-verification failures as failed instead of complete. Failed collection tasks remain visible as failed history; saved rows remain intact and can be retried when new source data is available.

### Revalidation and authentication failure (1 December 2026)

A new read-only SQLite overview confirmed the same 302,475 of 302,610 cells and 135 exact gaps. November 8's NSE F&O special session is 14:20 through 15:40; the expected minute grid ends at 15:39. The database contains one missing series-minute on that session (PE ATM+9 at 14:20), not a 15:30 close. The date summary's "42/42 series" only means each series has at least one row; the minute audit is the completeness check.

Live re-probes for November 5 and November 8 now receive Dhan `DH-901` (invalid or expired access token). The configured token's recorded expiry is past in IST; a renewal attempt correctly refused to renew an expired token. No candle data was written by these probes. Dhan documents web-generated access tokens as 24-hour tokens and permits renewal only while a token is active; generate a fresh Dhan Web token and save it in Admin > Data Manager before attempting another download. [Dhan authentication documentation](https://dhanhq.co/docs/v2/authentication/)

The collector now reports expired credentials explicitly, and the feasibility endpoint rejects an expired or missing token before making provider probes. If Dhan rejects a token during a series batch, the job stops the remaining requests. A fresh credential is still required before live repair can resume.

### Credential recovery audit (1 December 2026)

The configured session file is the only Dhan Data API credential source available to the history service, and its access token is expired. The `.env` configuration contains a client ID and daily access token but no Dhan API key, API secret, PIN, or TOTP secret. The separate encrypted broker-connection store contains no Dhan credentials. Therefore this checkout cannot mint another token or switch to a second local Dhan session. The administrator must generate a fresh token in Dhan Web and save it through Admin > Data Manager before Dhan can be queried again. No token value was read into this report.

At this audit, there are no active jobs or download tasks. The canonical November database remains at 302,475 / 302,610 expected cells, with 135 missing candles across 12 minute marks. SQLite `quick_check` is `ok`; the remaining work is data retrieval and a post-download exact-grid verification, not database corruption.

### Fresh-token repair attempt (1 December 2026)

The administrator updated the Dhan token in `.env`. After loading `.env` explicitly, the token was valid through `2026-12-02T03:15:58Z`. A direct single-session `POST /v2/charts/rollingoption` request for NIFTY CE ATM on 2026-11-05 returned HTTP 200 and valid OHLCV, but the response contained only **372 of the 375** expected regular-session candles. Its first returned timestamp was 09:18; **09:15, 09:16, and 09:17 were absent from the provider response**.

The admin database repair workflow was then run for NIFTY weekly nearest expiry, 2026-11-02 through 2026-11-30, ATM-10 through ATM+10, CE and PE. It issued the planned repair requests for 42 incomplete series. The final SQLite grid remained **302,475 / 302,610**, with **135 missing cells** at the same 12 minute marks listed above. The 42 series tasks failed exact-grid verification because the returned history still omitted expected candles; there were no authentication, DH-905, or transport errors in those tasks. This confirms an incomplete response rather than a failed database write or token rejection. SQLite `quick_check` remains `ok`, with 0 invalid OHLCV rows and 0 value conflicts in the selected range. No candles were synthesized.

An additional raw-response probe requested Nov 4–6 (two calendar days) to check whether the missing Nov 5 opening minutes were a single-day boundary issue. Dhan rejected that overlapping request with HTTP 400 `DH-905`; it returned no candles for that request. This account therefore has only the accepted single-day response for this retry path, and that response starts at 09:18.

The local fallback audit was repeated after the fresh-token repair: the saved NIFTY option master has 4,936 rows but zero contracts for the November weekly expiries (Nov 3, 10, 17, and 24), so the individual-contract endpoint cannot be addressed for those dates. FYERS is not configured. The existing `historical_options.sqlite` / ZIP source audit is recorded above and no usable alternate option archive is present. There is no local source left from which to reconstruct the missing OHLCV.

### External source lead for the 126 Nov 5 opening cells (1 December 2026)

A read-only scan of Downloads found `NIFTY_historical_options_nov.zip`, a valid ZIP with 209 option files, but all files are under expiry `2026-12-01`. It is not the nearest weekly expiry for Nov 5 (Nov 10), so importing it into the missing nearest-expiry cells would be incorrect. The other local month ZIP starts Nov 16 and cannot cover Nov 5.

An external historical-data catalog advertises 1-minute NIFTY options through Nov 2026 and says its 2026 pack includes the nearest weekly expiries plus monthly contracts; the listed 2026 pack is ₹2,999. Its public free sample covers Sep 15–17, not Nov 5, and requires an email/mobile submission. This is only a candidate source: the exact Nov 5 expiry/strike rows and the 126 timestamps have not been verified. Do not purchase, submit personal contact details, or import it as proof of completeness without first checking a Nov 5 sample or receiving the files. [Catalog coverage](https://optionsdata.shop/coverage), [2026 NIFTY pack details](https://optionsdata.shop/packs/nifty-options-1-minute-2026).

The server's live `.env` refresh middleware now also covers `/api/admin/market-data` routes. A fresh token saved in `.env` is therefore loaded when an admin database repair starts, without depending on a separate market-feed request to refresh the environment.

**Pending to reach zero missing:** Dhan must return the 135 exact missing candles, or the account owner must configure another licensed source that can provide those historical option bars. The stored data is already verified structurally; the remaining deficit is provider-returned history. Re-running the same request may verify again, but this successful HTTP response proves that a retry alone cannot fill the three common Nov 5 opening minutes and the remaining one-off gaps. Keep those timestamps visibly incomplete until genuine OHLCV is obtained.

### Corrected weekly and monthly refresh (1–2 December 2026)

This section supersedes earlier November-only row counts and authentication status above. The Dhan session used for this refresh was active during collection.

The NIFTY historical database was rebuilt from Dhan rolling-option responses for 2026-10-01 through 2026-11-30. The verified NSE calendar contains 40 sessions in this range (15,095 index-option minutes, including the 80-minute Muhurat session). Each mode requested 42 CE/PE ATM-offset series for each session, for 1,680 provider requests per mode.

| Selection | Expected cells | Stored Dhan candles | Unresolved exact gaps | Completeness |
| --- | ---: | ---: | ---: | ---: |
| Weekly nearest, month-end expiry included in the rolling window | 633,990 | 633,846 | 144 | 99.97729% |
| Monthly nearest, monthly expiries only | 633,990 | 632,908 | 1,082 | 99.82933% |

Weekly labels now follow the session calendar: Oct 6, Oct 13, Oct 19, Oct 27, Nov 3, Nov 9, Nov 17, Nov 23, and Dec 1. Monthly-mode labels are only Oct 27, Nov 23, and Dec 29. The stale duplicate weekly labels for Nov 3 on Oct 21–27 and Dec 1 on Nov 18–23 were removed during the scoped replacement.

All 1,266,754 stored rows came from Dhan responses. They carry no invented Security ID; each has a request/calendar identity containing the selected weekly or monthly family and Dhan code, the resolved NSE expiry, side and ATM offset. A row-by-row check found zero identity, expiry, timestamp, session-bound, OHLCV, or strike-to-spot mapping errors. For each selection, stored candles plus unresolved gap rows account for exactly all 633,990 expected cells. SQLite `quick_check` returned `ok`; no stage table remains. Other symbols, expiry steps, date ranges, and databases were not changed.

The remaining missing cells were not filled from stale data or proxies. Weekly gaps are 5 on Oct 1, 1 on Oct 9, 3 on Oct 19, 2 on Nov 2, 2 on Nov 3, 3 on Nov 4, 126 on Nov 5, 1 on Nov 8, and 1 on Nov 23. Monthly gaps remain in the database gap ledger with the exact expected timestamp, series, Dhan task and response details. The two full-refresh job ledgers contain 3,360 unique planned tasks and 3,540 recorded provider attempts: weekly has 1,680 tasks and 1,860 attempts (1,628 passed exact-grid verification, 52 remain incomplete), while monthly has 1,680 tasks and 1,680 attempts (1,509 passed, 171 remain incomplete). A separate 171-task monthly retry returned no missing timestamps. These incomplete tasks have valid provider responses but do not contain every expected candle; they are recorded as provider gaps, not transport or authentication failures.

The exact-contract Dhan intraday endpoint returned HTTP 200 but zero bars for two sampled monthly gaps where the Dec 29 contract ID was available. The saved FYERS session expired on Nov 17 and has no refresh credential, so FYERS could not serve as a live fallback. No alternate licensed provider with an active credential is configured. These are the current blockers to filling the remaining 1,226 cells.

The rolling expiry resolver and archive paths now keep weekly and monthly selections separate, use the month-end expiry in a weekly window, and reject rows whose stored expiry disagrees with the session calendar. A direct SQLite audit applying the archive's exact identity and OHLC validation predicate accepted all 633,846 weekly and 632,908 monthly rows before the monthly rows were removed. Stored-data ZIPs now include `gaps.csv` with every exact unresolved timestamp, calendar-selected expiry, attempt count and provider reason. The two older ZIP files in `data/exports` are truncated: both contain a local-file header but no end-of-central-directory record. The streaming ZIP writer now validates the final central directory and rejects duplicate entry names before a job can be marked ready; this prevents a truncated file from being offered as a successful export. The stored-data ZIP route successfully completed a weekly October archive; Python's ZIP reader validated its central directory and all entry CRCs. Node.js/npm are not available in this shell, so the TypeScript test suite could not be invoked. `git diff --check` passed.

### Monthly data removed (2 December 2026)

At the user's request, the NIFTY monthly-cycle October–November 2026 dataset was removed from `dhan_historical_options.sqlite`: 632,908 candles, 1,082 unresolved monthly gaps, 1,509 monthly coverage rows, and 1,851 monthly download-task rows. No monthly-cycle candles remain in this database. The weekly October–November dataset remains at 633,846 candles with 144 unresolved gaps. The database passed `quick_check`; compaction reduced the main SQLite file from 958,427,136 bytes to 343,797,760 bytes (614,629,376 bytes reclaimed). A fresh weekly October archive was generated and validated as a ZIP with 336 entries; `gaps.csv` contains the 9 October gaps. The monthly counts above document the completed refresh before removal and are retained as migration evidence.
