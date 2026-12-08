---
type: architecture
subsystem: backend
module_path: "package.json; vite.config.ts; tsconfig.json; README.md"
upstream: ["[[System_Architecture]]", "[[Authentication_and_Config]]", "[[Database_Architecture]]"]
downstream: ["[[2026-12-02_Vault_Sync]]"]
---
# Build, Test, and Deploy
**Purpose:** npm scripts define local development, browser build, TypeScript check, unit tests, and server start. Production operations require a persistent data root and deployment secrets.

**Status:** Build/test scripts and deployment guidance are present; `package.json` contains no deployment automation. This task did not run app checks or deploy.

## Connections
- **Upstream:** `package.json`, `vite.config.ts`, `tsconfig.json`, `README.md`.
- **Downstream:** compiled Vite assets and Node/Express runtime.
- **Related Rules:** [[Authentication_and_Config]], [[Database_Architecture]]

## Commands and constraints
- Runtime: Node.js 22.13+ (`node:sqlite`). `npm run dev`: `tsx watch server.ts`; `npm start`: `tsx server.ts`.
- `npm run build`: `vite build`; `npm run lint`: `tsc --noEmit`; `npm test`: `tsx --test src/**/*.test.ts`.
- Production needs HTTPS, persistent writable `data/` (or configured `ALGOTRADE_DATA_DIR`), backups, monitoring, and server-only secrets.
- See [[2026-12-02_Vault_Sync]] for checks actually run during vault synchronization.

## Invariants (Bug-Check Rules)
- Do not mark tests/build as passing unless run and results are recorded in that session handoff.
- Keep app server and durable data storage lifecycle aligned across deploy/restart.
- Never package `.env` or runtime credentials in frontend assets or vault notes.
