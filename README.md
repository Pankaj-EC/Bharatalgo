# AlgoTrade IN

Indian equities and F&O research portal with market dashboards, strategy authoring, historical backtests, options analytics, paper trading, and administrator data tools.

## Data flow and limits

- The Express server uses operator-owned Dhan Data API credentials for quotes, candles, and option-chain snapshots. These credentials do not authorize personal broker orders.
- Quotes and history are served by the server. Spot candles are cached in `data/market_cache/`; option history and captured option-chain snapshots are stored in SQLite under `data/`.
- Admins can import per-contract `.txt` files or nested monthly `.zip` archives containing option OHLCV rows. Imported raw bars are retained; matching NIFTY 1-minute spot candles are used to calculate ATM offsets. Rows without a matching spot minute remain unassigned and are excluded from ATM-offset exports.
- Strategies, paper bots, trades, and suggestions are stored in browser `localStorage`; they are browser-local and are not a durable shared ledger.
- Live order deployment is disabled. `/api/broker/live-deploy` rejects dispatch and no personal broker adapter is installed. The kill switch affects the local paper-trading UI only.
- Dhan's option-chain API is a live snapshot endpoint. This app can collect future snapshots, but cannot backfill historical chain data from before collection began. Historical exports combine available imported contract bars with live snapshots; missing strike/date data is not synthesized.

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
