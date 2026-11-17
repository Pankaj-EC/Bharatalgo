<<<<<<< HEAD
# AlgoTrade IN

An Indian equities and F&O strategy research portal. It combines market dashboards, strategy authoring, historical backtests, options analytics, virtual trading, and administrator data operations.

## Data and execution flow

- The server reads the operator's Dhan Data API credentials from environment variables or the Admin data manager. Those credentials supply market quotes, historical candles, and option-chain data; they are not a user's execution account.
- The browser refreshes quotes every four seconds. Historical candles are requested on demand, bounded by interval, then cached under `data/market_cache/`; rolling-option history is cached in SQLite.
- Strategies and backtests run in the browser using fetched/cached candles. Options scenario calculations can use a real option-chain snapshot; manually entered premiums/IV remain assumptions.
- Virtual trading state is browser-local. It is not a durable server ledger, and the current bot monitor marks some open equity positions but does not evaluate a live strategy signal loop. F&O virtual bots are not supported.
- Live deployment is fail-closed: `/api/broker/live-deploy` rejects dispatch. There is no personal broker order adapter, so no real order can be sent. Dhan data access does not authorize a user's trading account.
- Accounts use server-side password hashes and HttpOnly sessions. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to bootstrap the initial administrator. New accounts are traders with the Free tier; provisioning and billing are not implemented.

## Run locally

Requires Node.js 22.13+ (the server uses `node:sqlite`).

```sh
npm install
copy .env.example .env
# Set at least ADMIN_EMAIL and ADMIN_PASSWORD; set Dhan data credentials to enable live data.
npm run dev
```

The application runs at `http://localhost:3000`. For production, serve behind HTTPS, provide persistent writable storage for `data/`, configure backups and monitoring, and use deployment-specific secrets. `npm run build` builds the browser app; `npm start` runs the server.

## Current limits

This repository is not ready to route real-money orders. Before enabling execution, it needs per-user broker OAuth/account linking, verified broker adapters and order reconciliation, server-side signal evaluation and durable bot/position state, operational risk controls, and end-to-end broker sandbox validation. Admin Dhan credentials must remain data-only.
=======
# Bharatalgo
>>>>>>> origin/main
