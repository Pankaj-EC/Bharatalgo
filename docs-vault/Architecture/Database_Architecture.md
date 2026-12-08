---
type: architecture
subsystem: backend
module_path: "src/core/*Store.ts; src/core/dataDirectory.ts"
upstream: ["[[Server_and_API]]", "[[Authentication_and_Config]]"]
downstream: ["[[Persistence_and_Jobs]]", "[[Candle_Store]]", "[[Historical_Option_Pipeline]]"]
---
# Database Architecture
**Purpose:** Node `DatabaseSync` SQLite stores separate account, market, paper, live-order, and admin state. `dataDirectory.ts` uses `ALGOTRADE_DATA_DIR` or project `data/`; candle cache files are under `market_cache/`.

**Status:** Implemented. The list below describes source schemas, not a read of current database contents.

## Connections
- **Upstream:** store modules initialize tables lazily; each database has its own schema and lifecycle.
- **Downstream:** see [[Persistence_and_Jobs]], [[Candle_Store]], [[Historical_Option_Pipeline]].
- **Related Rules:** [[Integrity_Invariants]]

## SQLite map
- `auth.sqlite`: `auth_users`, `auth_sessions`, `broker_link_requests`.
- `user_workspace.sqlite`: `user_workspace_state` (versioned JSON strategies/settings by user).
- `paper_trading.sqlite`: `paper_trading_state`, `paper_runtime_candles`, `paper_runtime_control`.
- `live_execution.sqlite`: `live_order_intents`, `live_order_events`, `live_execution_controls`, `live_execution_control_events`.
- `broker_connections.sqlite`: per-account broker credentials; Dhan personal tokens are encrypted.
- `fno_market.sqlite`: `fno_option_candles`, `fno_option_coverage`, `fno_expiry_dates`, `fno_expiry_coverage`, `fno_expired_contracts`, `fno_api_daily_usage`.
- `dhan_historical_options.sqlite`: `dhan_instrument_master_snapshots`, `dhan_option_contracts`, historical candles/conflicts, download tasks, gaps, coverage, `dhan_option_master_probe_log`.
- `historical_options.sqlite`: imported historical option candles and archive import jobs; uploads under `option_archive_uploads/`.
- `option_snapshots.sqlite`: captured option-chain snapshots and collector configuration.
- `admin_activity.sqlite`, `admin_export_jobs.sqlite`: `admin_activity_events`, `admin_export_jobs`.
- `market_cache/`: JSON spot series; Dhan/FYERS session JSON files also use the shared data root.

## Invariants (Bug-Check Rules)
- DB files and live contents are runtime state; never infer row counts from schema or old reports.
- Keep paper sampled candles separate from historical/cache series; preserve provenance and account ownership.
- WAL sidecars are SQLite-managed; use store APIs and integrity checks rather than manual file edits.
