Continue **AgentGuard** in this directory. Inspect the Milestone 1 scaffold and installed packages first; do not read or copy other folders on this machine. Keep Next.js 15 + TypeScript + plain CSS stack, strict types, no Tailwind.

## Milestone 2 — cryptographic core, validation schemas and database layer

### `src/lib/canonical.ts`
- Deterministic canonical JSON: recursively sort object keys lexicographically (UTF-16/codepoint stable), preserve array order, omit `undefined` object properties, reject non-finite numbers, handle nested objects/arrays/null/bool/string/number. Export `canonicalize(value): string`, `canonicalBytes(value): Uint8Array`, and `sha256Hex(valueOrString)`, `sha3_256Hex(valueOrString)` (use `@noble/hashes` sha256/sha3_256 on canonical bytes).

### `src/lib/crypto.ts`
Genuine post-quantum + classical hybrid cryptography using installed `@noble/post-quantum` and `@noble/curves` (inspect their actual v0.8.1 / v2 exports and types — do not stub crypto).
- **ML-DSA-65 (NIST FIPS 204 / Dilithium3)** keygen/sign/verify via `@noble/post-quantum`.
- **Ed25519** keygen/sign/verify via `@noble/curves`.
- **Hybrid default:** signatures are `{ alg: "hybrid-ed25519-ml-dsa-65", ed25519: base64, mlDsa65: base64 }`; signing requires both private keys; **verification must pass for BOTH** (reject if either fails or malformed).
- Canonical JSON bytes are always signed/verified; never sign raw uncanonicalized objects.
- Types: `HybridKeyPair` (public keys and private keys base64 strings), `HybridPublicKey`, `HybridSignature`.
- Functions (export clearly):
  - `generateHybridKeyPair(): HybridKeyPair`
  - `signHybrid(message: unknown, privateKeys): HybridSignature`
  - `verifyHybrid(message: unknown, signature, publicKeys): boolean`
  - `generateSigningKeyMaterial()` maybe returns both keypairs/base64 for DB storage.
  - `randomBytes(n)`, `randomHex(n)`, `randomId(prefix?)` (UUID-like/stable), `base64Encode/Decode`, `constantTimeEqual(a,b)`.
  - `generateApiKey(prefix = "ag_live_")` → `{ key: rawKey, hash: sha256Hex(rawKey), prefix: first 12 chars, last4 }`; `hashApiKey(raw)`; hashed API keys only stored (raw shown once).
  - `verifyApiKey(raw, storedHash)` constant-time hash compare.
  - **AES-256-GCM envelope encryption** (Node `node:crypto`): `parseMasterKey(base64)` requires exactly 32 bytes; `encryptSecret(plainText, masterKeyBase64OrBuffer)` → `{ v:1, alg:"aes-256-gcm", iv, ciphertext, tag }` all base64; `decryptSecret(envelope, masterKey)` verifies auth tag and throws on tamper/wrong key; `generateMasterKey()` returns 32-byte base64 (for .env setup only).
- Audit-chain helpers can live in audit module later; but export `hashChainEntry(prevHash, entry)` maybe in canonical? Keep crypto focused.

### `src/lib/validate.ts`
Zod v4 schemas + exported TS types for:
- `AuthorizeRequest`: `{ agent_id?: string, request_id: string (8..128 safe), action: string (2..80), amount: integer >= 0 and <= 10_000_000 (INR), currency?: "INR" default, rail?: string, counterparty?: string, metadata?: record (small), description?: string }`. Amount in whole rupees (integer) for this product.
- `AgentInput`: name, kind/type (e.g. collections/underwriting/kyc/payouts/custom), description?, scopes?
- `MandateInput`: agent_id, name, allowed_actions string[], allowed_rails string[] optional, per_txn_cap integer >=0, daily_cap integer >=0, monthly_cap? integer >=0, approval_threshold integer >=0 (above this requires human approval), require_human_actions string[], valid_from/valid_until ISO optional, status active/revoked/expired, risk_tier LOW|MEDIUM|HIGH.
- `DecisionAction` enum for actions used in demo: `issue_refund`, `payout`, `disburse_loan`, `kyc_override`, `change_credit_limit`, `update_bank_account`, `send_collections_message`, `close_account`, `credit_limit_increase`, etc — flexible z.string action but helper `SENSITIVE_ACTIONS` constants.
- `ApprovalDecision` `{ approval_id, decision: "approve"|"deny", reason?, operator? }`.
- `KillSwitchInput` `{ active: boolean, scope: "tenant"|"agent", agent_id?, reason? }`.
- `RotateKeyInput`, `ReceiptVerifyRequest` `{ receipt: string | object, action?, amount? }`.
- Helpers `parseOrThrow`/`formatZodError` for route handlers.
- Keep validation messages clear; trim strings; forbid unknown keys where sensible.

### Database schema — `src/lib/schema.ts` with exported `SCHEMA_SQL` (Postgres-compatible SQL; also write `migrations/001_init.sql` with the same DDL later milestone? do it now: create file)
Design tables for full product (use app-generated UUID text primary keys, timestamptz, jsonb, bigint/integer):
- `tenants`: `id` text pk, `slug` unique, `name`, `kind` ('owner'|'sandbox'), `status` ('active'|'suspended'), `created_at`, `updated_at`.
- `tenant_secrets`: `tenant_id` pk references tenants, `signing_public_keys` jsonb (ed25519+mlDsa65 public), `signing_private_enc` jsonb (AES-GCM envelope or local JSON in dev), `owner_session_secret_enc` jsonb, `api_key_pepper`? optional, `created_at`, `rotated_at`; also legacy/local plaintext-dev columns if needed — keep production-ready shape: store encrypted envelope JSON with key material, plus local dev mode can encrypt with a generated file master key if env missing? For this milestone just schema supports encrypted jsonb; runtime policy in later prompts.
- `agents`: `id` text pk, `tenant_id` fk, `name`, `kind`, `description`, `status` ('active'|'paused'|'revoked'), `api_key_hash` unique, `api_key_prefix`, `api_key_last4`, `api_key_expires_at` timestamptz nullable, `api_key_rotated_at`, `request_signature_required` boolean default false, `created_at`, `updated_at`.
- `agent_public_keys`? store request-signing Ed25519 public key on agents: add `request_signing_public_key` text nullable.
- `mandates`: `id` pk, `tenant_id`, `agent_id`, `name`, `status` ('active'|'revoked'|'expired'), `allowed_actions` jsonb text[], `allowed_rails` jsonb, `per_txn_cap` bigint, `daily_cap` bigint, `monthly_cap` bigint nullable, `approval_threshold` bigint, `require_human_actions` jsonb text[], `risk_tier` ('LOW'|'MEDIUM'|'HIGH'), `valid_from` timestamptz nullable, `valid_until` timestamptz nullable, `version` integer default 1, `signature` jsonb (hybrid signature over canonical mandate payload), `payload_hash` text, `created_at`, `updated_at`, `revoked_at`, `revoked_reason`.
- `authorizations`: `id` pk, `tenant_id`, `agent_id`, `mandate_id` nullable, `request_id`, `action`, `amount` bigint, `currency` default INR, `rail`, `counterparty`, `decision` ('ALLOW'|'PAUSE'|'BLOCK'), `reasons` jsonb (array of `{code,message}`), `evaluated_policy_version` int, `receipt_id` nullable, `created_at`; unique `(tenant_id, agent_id, request_id)` (or tenant+request_id) for replay.
- `approvals`: `id` pk, `tenant_id`, `agent_id`, `mandate_id`, `authorization_id` nullable, `request_id`, `action`, `amount`, `payload` jsonb, `status` ('pending'|'approved'|'denied'|'expired'|'cancelled'), `requested_at`, `expires_at`, `decided_at`, `decided_by`, `decision_reason`, `approval_token_hash`? optional.
- `audit_events`: `id` pk, `tenant_id`, `seq` bigint (per-tenant sequence), `ts` timestamptz, `actor_type` ('agent'|'owner'|'operator'|'system'), `actor_id`, `event_type`, `action` nullable, `amount` bigint nullable, `decision` text nullable, `request_id` nullable, `agent_id` nullable, `mandate_id` nullable, `summary` text, `data` jsonb, `prev_hash` text, `entry_hash` text (sha256 over canonical entry+prev), `sha3_hash` text optional, `checkpoint_signature` jsonb nullable (hybrid signature by tenant key on checkpoints), `created_at`; unique `(tenant_id, seq)`.
- `receipts`: `id` pk (receipt_id), `tenant_id`, `agent_id`, `mandate_id`, `authorization_id`, `request_id`, `action`, `amount`, `currency`, `issued_at`, `expires_at`, `payload` jsonb, `signature` jsonb hybrid, `public_key_fingerprint` text, `verified_at` nullable.
- `nonces`: `tenant_id`, `agent_id`, `request_id`, `used_at`, `expires_at`, primary key `(tenant_id, agent_id, request_id)`.
- `kill_switches`: `id` pk, `tenant_id`, `scope` ('tenant'|'agent'), `agent_id` nullable, `active` boolean, `reason`, `updated_by`, `updated_at`; unique active per scope maybe index.
- `velocity_counters`? For daily velocity use `daily_velocity` table `(tenant_id, agent_id, day date, total_amount bigint, count int, primary key(tenant_id, agent_id, day))` for atomic row locks; or compute from authorizations with row lock on a lock row; include table `velocity_locks`/`daily_velocity` to support production row-lock. Add `daily_velocity`: tenant_id, agent_id, day date, spent bigint default 0, tx_count int default 0, updated_at, primary key.
- `rate_limits` optional? memory later.
Add useful indexes: agents(tenant_id,status), mandates(tenant_id,agent_id), authorizations(tenant_id,created_at), approvals(tenant_id,status), audit_events(tenant_id,seq), receipts(tenant_id,expires_at), nonces(expires_at), etc.
Provide `SCHEMA_SQL` with `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`.
- `migrations/001_init.sql` same DDL (can be generated from SCHEMA_SQL manually; keep identical).

### Database adapter — `src/lib/db.ts`
- Support **local PGlite** (`@electric-sql/pglite`) by default (data dir `.pglite`; in tests `AGENTGUARD_TEST=1` → in-memory `new PGlite()`), and **Postgres** via `pg` Pool when `DATABASE_URL` is set (use global singleton across Next dev hot reload).
- Export `getDb()` (raw adapter), `query<T>(sql, params?)` → `{rows, rowCount}`, `one<T>(sql, params?)` → first row or null, `tx<T>(fn)` with a transaction-scoped query/one object (`{ query, one }`) and commit/rollback; `migrate()` runs `SCHEMA_SQL` (and migrations idempotently); `resetForTests()` closes/clears for tests; `isPg()`.
- Parameter placeholders `$1, $2...` work for both; convert PGlite results (`result.rows`) and pg results uniformly; JSONB values can be passed as JSON strings in SQL params; document helper `json(value)`/`parseJson` if useful.
- Avoid edge-runtime; all server modules Node runtime. No top-level DB connection on import (lazy singleton) so `next build` does not need a DB.

### Tests (`tests/crypto.test.ts`, `tests/db.test.ts`)
- crypto: canonicalize stable key order/nested/arrays/undefined/non-finite rejection; sha256/sha3 known vectors or deterministic; hybrid keygen/sign/verify success; tampered message/signature fails; corrupted Ed25519 or ML-DSA part fails (both required); API key generation/hash/verify; AES-GCM round trip, wrong key/tamper throws; master key length validation.
- db: with `AGENTGUARD_TEST=1` in-memory PGlite: `migrate()` idempotent, insert/select tenant/agent/mandate, unique constraint/transaction rollback, `one` returns null, JSONB round-trip; reset between tests.
- Run `npm test` (tsx --test), `npm run lint` (tsc --noEmit), `npm run build` must still pass. Final report: exported APIs, schema table list, test counts, notes for engine milestone.
