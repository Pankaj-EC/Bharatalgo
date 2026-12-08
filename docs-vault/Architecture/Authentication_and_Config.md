---
type: architecture
subsystem: backend
module_path: "src/core/authService.ts; src/core/brokerCredentialStore.ts; src/core/dataDirectory.ts; .env.example"
upstream: ["[[Server_and_API]]"]
downstream: ["[[Trading_Context]]", "[[Live_Market_Feed]]", "[[Live_Execution]]", "[[Database_Architecture]]"]
---
# Authentication and Configuration
**Purpose:** Server-side account sessions, environment configuration, and encrypted broker credentials gate user, admin, market, and live-order routes.

**Status:** Implemented. Runtime effectiveness depends on deployment secrets, HTTPS, and operator configuration.

## Connections
- **Upstream:** login/register and environment values → `authService.ts`, `.env.example`.
- **Downstream:** authenticated routes; provider clients; `ALGOTRADE_DATA_DIR` selects persistent data root.
- **Related Rules:** [[Execution_Invariants]], [[Integrity_Invariants]]

## Invariants (Bug-Check Rules)
- Passwords use scrypt hashes; session tokens are stored hashed and sent in HttpOnly, SameSite=Lax cookies with 12-hour expiry.
- Never store API keys, tokens, or passwords in notes, client code, or committed environment files.
- Personal Dhan broker tokens use AES-256-GCM storage; live routing remains server-disabled unless explicitly configured.
