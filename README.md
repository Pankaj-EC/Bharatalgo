# AlgoTrade IN

Indian equities and F&O research portal with market dashboards, strategy authoring, historical backtests, options analytics, paper trading, and administrator data tools.

## Data flow and limits

- The Express server uses operator-owned Dhan Data API credentials for quotes, candles, and option-chain snapshots. These credentials do not authorize personal broker orders.
- Quotes and history are served by the server. Spot candles are cached in `data/market_cache/`; option history and captured option-chain snapshots are stored in SQLite under `data/`.
- Admins can import per-contract `.txt` files or nested monthly `.zip` archives containing option OHLCV rows. Imported raw bars are retained; matching NIFTY 1-minute spot candles are used to calculate ATM offsets. Rows without a matching spot minute remain unassigned and are excluded from ATM-offset exports.
- The admin historical downloader supports NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, and SENSEX defaults to ATM ±20 on both CE and PE (41 series per side, 82 total). It uses Dhan rolling options for expired ATM ±10, FYERS expired-contract history for outer ATM ±11–20, and exact Dhan Security IDs for supported active outer contracts. FYERS credentials enable an attempt but do not prove support; the live environment must return candles, and account-plan limits can leave gaps. The downloader stores normalized candles and provider contract symbols in `data/dhan_historical_options.sqlite`, writes resumable server-side jobs, and streams TXT files plus `metadata.csv` (per-candle ATM/spot and provider mapping) and `metadata.json` (inner, outer, CE, PE, and total candle coverage) into the ZIP. When Dhan's rolling response has no historical Security ID or explicit expiry, supported NSE products and verified sessions in 2021–2026 receive a concrete expiry from effective-dated NSE rules with `NSE_RULES_V1` provenance. This records expiry/strike/side identity without inventing a Security ID; unsupported products or dates remain unresolved.
- Authenticated strategies and risk/cost settings persist per account in data/user_workspace.sqlite. Paper bots and trade history persist per account in data/paper_trading.sqlite; AI suggestions and non-trading display preferences remain browser-local.
- Active equity paper bots are evaluated by a server worker against Dhan last-price samples. It closes sampled minute candles and stores them separately in `data/paper_trading.sqlite` with `dhan-live-quote-sample` provenance; it does not write them into historical market caches or fill missing minutes.
- F&O paper bots use explicit CE/PE strategy legs, exact current Dhan contract-master IDs, and fresh live Dhan option-chain quotes. The worker records one virtual option basket per signal, applies configured leg premium SL/target, supported overall amount/percent risk, slippage, spread, and date-specific F&O charges, and keeps contract-level P&L in the journal. It refuses futures, unsupported overall point-based risk, missing or stale chain quotes, and unresolved contracts; it never estimates an option premium from the index price. Paper execution supports 1m, 5m, and 15m strategies without volume/VWAP rules. These quotes are sampled at runtime and are not historical fills.
- The configured account daily-loss limit includes realized and marked open paper P&L; at the limit it pauses paper bots and virtually closes positions only when a fresh verified market mark is available. Open F&O baskets remain paused under monitoring when the last option quote is stale. The global paper kill switch sends no broker orders.
- FYERS expired intraday calls are locally limited to the conservative Standard allowance of 10/day by default and pause at the daily ceiling until the next IST day. Set `FYERS_EXPIRED_FNO_DAILY_LIMIT=500000` for a Prime account; the shared FYERS request queue still stays below the Standard per-minute rate. The local counter cannot see API usage made outside this app.
- The Dhan v2 execution adapter validates orders and supports order lifecycle reads, modification/cancellation, and correlation-ID reconciliation; adapter tests use a fake transport. Per-account Dhan tokens are stored AES-256-GCM encrypted. Live dispatch defaults off and requires `DHAN_LIVE_ROUTING_ENABLED=true`, current account credentials, Dhan static-IP readiness, a current timestamped quote and margin recheck, a verified daily-loss assessment, an enabled per-account kill switch, password verification, and an exact preview-hash/typed-confirmation match. Multi-leg orders dispatch in persisted preview order and stop at partial, rejected, or uncertain results; uncertain placements are reconciled by correlation ID and are never blindly retried. The account kill switch starts halted and blocks new dispatches; it does not cancel working broker orders. This is a manually confirmed F&O basket workflow, not an automated live strategy signal runner. Previewing and enabling the account control do not submit orders.
- Dhan states that static-IP whitelisting is required for order placement, modification, and cancellation; its `getIP` API is read-only, while IP setup/modification APIs can lock changes for seven days. This application calls only `getIP` for readiness checks. See [Dhan authentication and static-IP documentation](https://dhanhq.co/docs/v2/authentication/).
- The Settings page can refresh the connected user's same-day Dhan orders, trades, and positions using read-only APIs. The server removes client IDs and unapproved provider fields, bounds each collection to 500 rows, and never returns the access token. See [Dhan Orders and Trade Book](https://dhanhq.co/docs/v2/orders/) and [Dhan Portfolio and Positions](https://dhanhq.co/docs/v2/portfolio/). This account-activity view is not connected to paper-bot state and has no order controls.
- The authenticated paper kill switch persists an account-wide entry halt on the server; it may virtually close open equity positions at a fresh cached quote or option baskets at their last fresh option-chain marks. Positions without a fresh quote remain paused under exit monitoring and are closed by the paper worker after a verified quote returns. It sends no broker orders. Resume clears the engine halt, but bots stopped by the switch still require the normal user restart action.
- Dhan's option-chain API is a live snapshot endpoint. This app can collect future snapshots, but cannot backfill historical chain data from before collection began. Dhan rolling-option history supports five years and index ATM ±10; expired outer strikes use FYERS exact-contract history, while Dhan individual Security IDs are used only for eligible active contracts. Every request is checked first; missing contracts/candles remain gaps and are never synthesized.

In **Admin → Options database**, choose a supported index and session range, then review the coverage calendar and minute completeness analyzer. Fetch only missing series/sessions into SQLite. Create ZIP reads validated stored rows and never contacts Dhan; scoped deletion reopens matching gap entries for recollection. Jobs continue on the server across reloads, can be cancelled/resumed, and expose progress and error details.

## Run locally

Requires Node.js 22.13+ (`node:sqlite`).

```sh
npm install
copy .env.example .env
# Set ADMIN_EMAIL and ADMIN_PASSWORD; configure Dhan Data API credentials to enable market data.
npm run dev
```

Open `http://localhost:3000`. Production deployments need HTTPS, persistent writable storage for `data/`, backups, monitoring, and deployment-specific secrets. Admin credentials are provisioned from the environment on first startup.

## Checks

`npm run build`, `npm run lint`, and `npm test` run the browser build, TypeScript check, and unit tests.
