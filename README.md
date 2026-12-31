# DDASHAGENT

**AI Agent Authorization, Mandate & Kill-Switch Control Plane** for Indian fintech and BFSI teams.

DDASHAGENT is a control plane that sits between autonomous AI agents and the financial rails they call. It lets an operator register agents, issue scoped and cryptographically signed mandates, evaluate every agent action deterministically, pause high-risk actions for human approval, issue short-lived signed receipts, and record every decision in a tamper-evident audit ledger. A workspace-wide or per-agent kill switch gives operators an immediate, auditable stop.

> **Important:** DDASHAGENT is a reference implementation, not a certified core-banking or regulated-fintech platform. Mappings to RBI responsible-AI guidance and the MeitY AI-governance consultation are technical notes; those materials are voluntary/non-prescriptive guidance or consultation inputs, not a legal mandate, and DDASHAGENT claims no compliance certification. See [Security limitations and threat model](#security-limitations-and-threat-model).

## Architecture

```
┌──────────────────────────── Console (Next.js 15 App Router) ────────────────────────────┐
│ Overview · Agents · Mandates · Approvals · Audit Ledger · Kill Switch · API Playground  │
│ Owner sign-in modal · sandbox banner · HttpOnly same-origin cookies                     │
└───────────────┬──────────────────────────────────────────────────────┬──────────────────┘
                │ /api/console/* (cookie auth + same-origin guard)    │ /api/auth/*
                ▼                                                      ▼
┌────────────────────────────── Gateway API (/api/v1/*) ─────────────────────────────────┐
│ POST /api/v1/authorize · GET /api/v1/authorize/status · POST /api/v1/verify-receipt     │
│ Auth: x-agent-key (+ optional Ed25519 signature) / x-gateway-key / console viewer      │
└───────────────┬──────────────────────────────────────────────────────┬──────────────────┘
                ▼                                                      ▼
┌───────────────────────── Policy + Runtime engine ───────────────────────────────────────┐
│ evaluateAuthorization → BLOCK / PAUSE / ALLOW                                           │
│ nonce replay guard · daily velocity row lock · approvals (15m TTL, re-check on decide) │
│ signed receipts (300s TTL) · kill switches · tenant-scoped queries                      │
└───────────────┬──────────────────────────────────────────────────────┬──────────────────┘
                ▼                                                      ▼
┌──────────────────────────── Cryptography (@noble/*) ────────────────────────────────────┐
│ Hybrid signatures: ML-DSA-65 (FIPS 204) + Ed25519 — both must verify                   │
│ Canonical JSON · SHA-256 + SHA3-256 audit chain · signed checkpoints every 5 events     │
│ AES-256-GCM secret envelopes · SHA-256-hashed API keys · HMAC-SHA256 owner sessions    │
└───────────────┬──────────────────────────────────────────────────────┬──────────────────┘
                ▼                                                      ▼
┌──────────────────────────── Storage (PGlite or PostgreSQL) ─────────────────────────────┐
│ tenants, tenant_secrets, agents, mandates, authorizations, approvals, audit_events,     │
│ receipts, nonces, kill_switches, daily_velocity, schema_migrations                      │
│ Embedded PGlite for local/demo/test · PostgreSQL via `pg` for production                │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

Key modules:

- **Console UI** (`src/app`, `src/components`): Next.js 15 App Router, React 19, TypeScript, plain CSS. Seven pages: Overview, Agents, Mandates, Approvals, Audit Ledger, Kill Switch, API Playground. No external fonts, CDNs, or images.
- **Gateway + console APIs** (`src/app/api`): JSON routes with a consistent error envelope and per-actor rate limiting.
- **Policy engine** (`src/lib/engine.ts`): pure deterministic evaluation of kill switches, agent/mandate status, action/rail allow-lists, caps, approval rules, and approval satisfaction.
- **Runtime** (`src/lib/runtime.ts`): transactional orchestration of authorization, replay idempotency, daily velocity reservation, approval decisions/expiry/re-check, receipt signing, and audit events.
- **Cryptography** (`src/lib/crypto.ts`, `canonical.ts`, `audit.ts`): genuine hybrid ML-DSA-65 + Ed25519 signatures, canonical JSON, SHA-256/SHA3-256 hash chains, AES-256-GCM envelopes, API-key hashing.
- **Database** (`src/lib/db.ts`, `schema.ts`, `migrations/001_init.sql`): one adapter API for both file/in-memory PGlite and PostgreSQL; migration runner records applied versions in `schema_migrations`.
- **Sandbox** (`src/lib/access.ts`, `seed.ts`): public visitors get an isolated, freshly seeded sandbox tenant keyed by an HttpOnly cookie; they can never see owner data.

## Five safeguards mapped to RBI/MeitY themes

RBI's responsible-AI guidance for the financial sector and MeitY's AI-governance consultation documents are **voluntary/non-prescriptive guidance and consultation inputs**, not a certified standard. The table below maps DDASHAGENT's implemented controls to common themes from those discussions. Audit export metadata carries informational labels (`RBI/2026-27/327`, `MeitY Dec 2026 Consultation`) together with an explicit note that the export is not a compliance certification, regulatory filing, or legal attestation.

| Safeguard theme | DDASHAGENT implementation |
| --- | --- |
| 1. Scoped authority / least privilege | Hybrid-signed mandates per agent with allowed actions/rails, per-transaction, daily and monthly caps, validity windows, versioned updates, and revocation. |
| 2. Human oversight / escalation | High-risk actions pause for human approval (`PAUSE`, 15-minute TTL), approvals expire lazily, and approving re-checks mandate, caps, velocity and kill switches before issuing a receipt. |
| 3. Incident response / kill switch | Tenant-wide and per-agent kill switches immediately block all actions with `KILL_SWITCH_ACTIVE`; activation/deactivation is audited and blocks pending approvals on re-check. |
| 4. Accountability / auditability | Every decision and operator action is appended to a per-tenant SHA-256 + SHA3-256 hash chain with hybrid-signed checkpoints every 5 events; chain verification and JSON/CSV export are available in the console and API. |
| 5. Verifiable authorization / isolation | ALLOW decisions issue short-lived (300-second default) hybrid-signed receipts; `/api/v1/verify-receipt` verifies signature, expiry, optional action/amount/tenant; sandbox visitors are isolated per cookie with owner data inaccessible. |

## Features

- **Deterministic policy engine** with explicit reason codes (`POLICY_ALLOWED`, `HUMAN_APPROVAL_REQUIRED`, `ACTION_NOT_ALLOWED`, `PER_TXN_CAP_EXCEEDED`, `DAILY_CAP_EXCEEDED`, `MONTHLY_CAP_EXCEEDED`, `KILL_SWITCH_ACTIVE`, and more).
- **Mandates** signed with hybrid ML-DSA-65 + Ed25519; console verifies each mandate's signature and shows validity.
- **Agent lifecycle**: create agent (API key shown once), pause/revoke/activate, rotate API key (old key invalidated immediately), default 90-day key expiry, optional per-agent Ed25519 request signing key.
- **Approval workflow**: pending queue with countdowns, approve/deny with optional reason, lazy expiry, policy re-check on approval, conflict responses when policy changes after pause.
- **Signed receipts** for every ALLOW, verifiable without exposing tenant private keys.
- **Tamper-evident audit ledger** with pagination, event-type filtering, chain verification, JSON/CSV export, and signed checkpoints.
- **Kill switch** at tenant or agent scope with reason, banner, and audit trail.
- **API Playground** with demo presets, request/result traces, and copyable curl/JS snippets.
- **Owner auth**: owner secret → HMAC-signed HttpOnly session cookie (`ag_owner`, 24h), login/logout/session endpoints, and a subtle Owner sign-in modal in the sidebar.
- **Public sandbox isolation**: per-visitor seeded sandbox tenant/cookie (`ag_sandbox`, 7d).
- **Production config validation**: strict mode refuses to start DB-backed code without `DATABASE_URL`, a valid 32-byte `DDASHAGENT_MASTER_KEY`, and a 32+ character `DDASHAGENT_OWNER_SECRET`.
- **Production deployment**: multi-stage standalone Dockerfile, PostgreSQL Docker Compose, healthcheck, GitHub Actions CI.

## Demo data and expected outcomes

`scripts/seed.ts` (and first owner load) seeds the owner workspace idempotently with four agents, four mandates, historical audit events, and two pending approvals:

| Agent | Mandate highlights |
| --- | --- |
| Payouts Disbursal Agent | `payout`, `issue_refund`, `disburse_loan`; per-txn 50,000, daily 200,000, monthly 1,500,000; approval threshold 10,000; human-required `issue_refund`, `disburse_loan`; HIGH risk |
| KYC Re-verification Agent | `request_document`, `verify_identity`, `update_customer_profile`; caps 0; human-required `update_customer_profile`; MEDIUM risk |
| Credit Underwriting Agent | `credit_limit_change`, `credit_limit_increase`, `disburse_loan`; per-txn 100,000, daily 400,000, monthly 2,000,000; approval threshold 50,000; HIGH risk |
| Collections Voice Agent | `send_collections_message`, `settle_account`, `payment_reminder`, `issue_refund`; per-txn 25,000, daily 100,000, monthly 500,000; approval threshold 15,000; human-required `issue_refund`; MEDIUM risk |

Expected demo outcomes (fresh seeded workspace):

| Action | Amount | Agent | Decision | Why |
| --- | --- | --- | --- | --- |
| `issue_refund` | 18,000 | Payouts Disbursal Agent | **PAUSE** | `issue_refund` is human-required and above threshold; returns an approval id |
| `payout` | 4,500 | Payouts Disbursal Agent | **ALLOW** | Within caps and below approval threshold; returns a signed receipt |
| `kyc_override` | 0 | KYC Re-verification Agent | **BLOCK** | Action is not in the KYC mandate |
| `credit_limit_change` | 75,000 | Credit Underwriting Agent | **PAUSE** | Above the 50,000 approval threshold |

Seed also creates two pending approvals for the owner workspace (`issue_refund` 18,000 and `credit_limit_change` 75,000). Seeded agents/mandates/audit events are fabricated demo data, not real institutional records.

## Quickstart (local PGlite)

Requires Node.js 20+.

```bash
npm install
npm run migrate    # applies migrations/001_init.sql and records 001_init in schema_migrations
npm run seed       # runs migrate + seeds the owner demo workspace (idempotent)
npm run dev        # http://localhost:3000
```

Other scripts:

```bash
npm run lint       # tsc --noEmit
npm test           # DDASHAGENT_TEST=1 tsx --test tests/*.test.ts
npm run build      # Next.js production build (standalone output)
npm run build:prod # same production build
npm start          # serve the production build
npm run bench      # optional in-process local PGlite authorization latency benchmark
```

With no environment variables, DDASHAGENT uses embedded PGlite in `./.pglite` (override with `DDASHAGENT_PGLITE_DIR`) and auto-generates a local master key in `<pglite-dir>/master.key` (mode `0600`, local demo mode only). In local development with `DDASHAGENT_PUBLIC_SANDBOX` unset, the console defaults to the owner workspace for convenience. Set `DDASHAGENT_PUBLIC_SANDBOX=1` to test the sandbox visitor flow locally, or set `DDASHAGENT_OWNER_SECRET` and use the sidebar **Owner sign in** modal.

## Using the console

- **Overview** — workspace KPIs, recent decisions, recent audit events, pending approvals preview, and demo action shortcuts.
- **Agents** — register agents (API key shown once), change status (active/paused/revoked), rotate API keys, configure optional Ed25519 request-signing public key, and revoke/update agents.
- **Mandates** — view signed mandates and signature validity, create new mandate versions, edit caps/actions/thresholds, revoke mandates.
- **Approvals** — pending queue with expiry countdown; approve/deny with a reason. Approving re-checks the entire policy; if a kill switch, revoked mandate, or changed caps now block the action, the approval is denied with a conflict and `BLOCK` authorization. Successful approval issues a signed receipt.
- **Audit Ledger** — paginated hash-chained events, event filters, per-checkpoint signature details, **Verify chain**, and JSON/CSV export.
- **Kill Switch** — activate/release tenant-wide kill switch or per-agent switches with an audited reason; red banner appears across the console while active.
- **API Playground** — compose an authorization (including presets), send it through the console-authenticated gateway path, inspect decision/reasons/receipt, copy curl/JS snippets. New ALLOW results show the receipt; PAUSE results show approval state.
- **Owner sign-in** — sidebar footer link opens a modal that posts the owner secret to `/api/auth/owner` and reloads; owners see a subtle **Sign out** link that posts to `/api/auth/logout`.

## API reference

Base URL is the deployment origin. All API responses are JSON except `GET /api/console/audit/export?format=csv` (CSV attachment). Security headers include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy` restrictions, and `Cache-Control: no-store` on JSON responses.

### Error envelope

All errors use:

```json
{
  "ok": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "details": { "optional": "context" }
  }
}
```

No stack traces or secret values are returned. Validation errors use HTTP 400 with `error.code = "VALIDATION_ERROR"` and `details.issues[]` containing `{path, message}`. Rate-limited responses are HTTP 429 with `Retry-After` seconds. Internal errors are logged server-side and return HTTP 500 `{ok:false,error:{code:"INTERNAL",message:"Unexpected error"}}`.

### Authentication methods

| Caller | Header / credential | Used by |
| --- | --- | --- |
| Agent | `x-agent-key: <api key>` (optionally `x-agent-timestamp`, `x-agent-signature`) | `POST /api/v1/authorize`, `GET /api/v1/authorize/status`, `POST /api/v1/verify-receipt` |
| Gateway | `x-gateway-key: <DDASHAGENT_GATEWAY_KEY>` | `POST /api/v1/verify-receipt` when the env var is set |
| Console viewer | HttpOnly cookie `ag_owner` (owner) or `ag_sandbox` (sandbox visitor) | `/api/console/*`, and viewer fallback on `/api/v1/authorize` / `verify-receipt` |

API key callers never receive cookies and may call `/api/v1/authorize` or `/api/v1/verify-receipt` cross-origin as long as they authenticate with headers. Console APIs rely on same-origin cookies; mutating console routes reject cross-site `Origin`/`Sec-Fetch-Site` headers with `403 CSRF_ORIGIN_REJECTED` (when those headers are present). No wildcard CORS headers are emitted.

### `POST /api/v1/authorize`

Requests an authorization decision.

**Headers (agent path)**

```http
Content-Type: application/json
x-agent-key: ag_live_...             # required for agent path
x-agent-timestamp: 1767225600000     # epoch milliseconds or ISO-8601, required for agent path
x-agent-signature: <base64 Ed25519>  # required if agent has request_signature_required=true or DDASHAGENT_REQUIRE_AGENT_SIGNATURES=1
```

**Headers (console viewer path)** — omit `x-agent-key`; a valid `ag_owner` or `ag_sandbox` cookie is used and `agent_id` is required in the body.

**Request body** (`AuthorizeRequestSchema`):

```json
{
  "agent_id": "agt_...",           // optional for agent-key path (must match the key's agent if supplied); required for viewer path
  "request_id": "req_2026_0001",   // 8–128 chars, idempotency key per tenant+agent
  "action": "issue_refund",
  "amount": 18000,                 // integer INR, 0..10000000
  "currency": "INR",               // only INR is accepted
  "rail": "upi",                   // optional, must match mandate allowed_rails when non-empty
  "counterparty": "Customer A",    // optional
  "metadata": { "ticket": "T-42" },// optional, max 32 keys and 4096 JSON bytes
  "description": "Customer refund" // optional, max 500 chars
}
```

Example agent request:

```bash
curl -sS -X POST "$BASE/api/v1/authorize" \
  -H 'Content-Type: application/json' \
  -H "x-agent-key: $AGENT_KEY" \
  -H "x-agent-timestamp: $(date +%s%3N)" \
  -d '{"request_id":"req_demo_allow_001","action":"payout","amount":4500,"currency":"INR"}'
```

Example ALLOW response (`200`):

```json
{
  "ok": true,
  "decision": "ALLOW",
  "proceed": true,
  "reasons": [{ "code": "POLICY_ALLOWED", "message": "Request is within the mandate policy" }],
  "authorization_id": "auth_...",
  "request_id": "req_demo_allow_001",
  "agent_id": "agt_...",
  "receipt_id": "rcpt_...",
  "approval_id": null,
  "replayed": false,
  "receipt": {
    "id": "rcpt_...",
    "receipt_id": "rcpt_...",
    "tenant_id": "ten_...",
    "agent_id": "agt_...",
    "mandate_id": "mnd_...",
    "authorization_id": "auth_...",
    "request_id": "req_demo_allow_001",
    "action": "payout",
    "amount": 4500,
    "currency": "INR",
    "issued_at": "2026-12-31T08:00:00.000Z",
    "expires_at": "2026-12-31T08:05:00.000Z",
    "payload": { "...": "signed payload fields" },
    "signature": { "alg": "hybrid-ed25519-ml-dsa-65", "ed25519": "base64", "mlDsa65": "base64" },
    "public_key_fingerprint": "sha256hex",
    "verified_at": null
  }
}
```

Example PAUSE response (`200`): `decision: "PAUSE"`, `proceed: false`, `receipt: null`, `approval_id: "apr_..."` and `approval: { approval_id, expires_at, status: "pending" }` (approval expires 15 minutes after request). Example BLOCK response (`200`): `decision: "BLOCK"`, `proceed: false`, `receipt: null`, `approval_id: null`, with `reasons[]` explaining the block.

Decision semantics:

- **ALLOW** — policy checks passed; runtime reserves daily velocity in the same transaction, issues a signed receipt (default TTL 300 seconds), and audits `authorization.evaluated` + `receipt.issued`. Only `ALLOW` sets `proceed: true`; a calling gateway must require `decision === "ALLOW"` **and** a valid receipt before releasing funds.
- **PAUSE** — policy requires human approval; no velocity is reserved and no receipt is issued; an approval row is created or reused (pending). Poll `/api/v1/authorize/status` or the console Approvals page. Pending approvals expire after 15 minutes (lazily on list/status/decide/replay).
- **BLOCK** — policy failed (kill switch, inactive agent/mandate, disallowed action/rail, invalid amount, cap exceeded, etc.); no approval overrides a block and no receipt is issued.

Idempotency/replay:

- The request nonce/request id is claimed only after successful agent authentication. Duplicate `request_id` with an existing authorization returns the stored result (`replayed: true`) without double-spending velocity or issuing a second receipt. A duplicate with no existing authorization returns `409 REPLAY_DETECTED`. Nonce TTL is 10 minutes; expired nonces are cleaned up during claims.
- Concurrent authorizations near a daily cap are serialized by `SELECT ... FOR UPDATE` on the `daily_velocity` row; the loser becomes `BLOCK` with `DAILY_CAP_EXCEEDED`.

#### Agent request signatures (Ed25519)

1. Register the agent's 32-byte Ed25519 public key (standard base64) and optionally enable required signatures:
   `POST /api/console/agents/:id/signing-key` with `{ "required": true, "public_key": "<base64>" }` (or PATCH `/api/console/agents/:id` with `request_signing_public_key` / `request_signature_required`).
2. Canonicalize the JSON request body: recursively sort object keys lexicographically, preserve array order, omit object properties whose value is `undefined`, encode strings with standard JSON escaping, `-0` becomes `0`, no extra whitespace, UTF-8 bytes.
3. Sign those canonical bytes with Ed25519 and base64-encode the 64-byte signature into `x-agent-signature`.
4. Send `x-agent-timestamp` as Unix epoch milliseconds or an ISO-8601 timestamp. The server requires `|now - timestamp| <= 120000 ms` (±120 seconds).
5. The timestamp and headers are **not** part of the signed bytes; combine this with the nonce/replay guard, short-lived request ids, and TLS.

If signatures are required (agent flag or `DDASHAGENT_REQUIRE_AGENT_SIGNATURES=1`) but the agent has no public key registered, the API returns `403 SIGNING_KEY_NOT_CONFIGURED`. A missing or invalid signature returns `401 BAD_AGENT_SIGNATURE`. A stale/missing timestamp returns `401 STALE_TIMESTAMP` / `400 MISSING_TIMESTAMP`.

### `GET /api/v1/authorize/status`

Query parameters: `request_id` (required) and `agent_id` (required for viewer path; must match agent key if supplied on agent path).

- Agent auth: `x-agent-key: ag_live_...`
- Viewer auth: owner/sandbox cookie.

Returns `{ ok: true, request_id, agent_id, authorization_id, decision, proceed, reasons, receipt_id, approval_id, created_at, receipt?, approval? }` or `404 AUTHORIZATION_NOT_FOUND`. This is the approval polling endpoint: while pending, `decision` is `"PAUSE"` and `approval.status` is `"pending"`; after decision/expiry the stored authorization/receipt/approval state is returned.

### Approval workflow

Approvals are acted on from the console:

- `GET /api/console/approvals?status=pending|all` — lists approvals for the viewer tenant; pending list lazily expires stale rows and marks related authorizations `BLOCK` with `APPROVAL_EXPIRED`.
- `POST /api/console/approvals/:id/decision` — body `{ "decision": "approve" | "deny", "reason": "optional text" }`.
  - Approve locks the approval row, re-evaluates agent status, mandate status/validity, caps, monthly/daily velocity, and kill switches. On success it reserves daily velocity, issues a receipt, updates the authorization to ALLOW, and audits `approval.approved` + `receipt.issued`.
  - Re-check failure returns `409 APPROVAL_RECHECK_FAILED` with `details.reasons`, marks approval `denied` and authorization `BLOCK`, and audits `approval.recheck_failed`.
  - Expired approval returns `409 APPROVAL_EXPIRED`, marks approval `expired` and authorization `BLOCK`, and audits `approval.expired`.
  - Already-decided approval returns `409 APPROVAL_NOT_PENDING`.
  - Deny marks approval `denied`, authorization `BLOCK` with `APPROVAL_DENIED`, and audits `approval.denied`.

### `POST /api/v1/verify-receipt`

Verifies a receipt issued by an ALLOW decision.

**Request body** (`VerifyReceiptBodySchema`):

```json
{
  "receipt_id": "rcpt_...",
  "action": "payout",        // optional expected action
  "amount": 4500,            // optional expected amount
  "tenant_id": "ten_..."     // optional expected tenant
}
```

**Authentication options**

- `x-agent-key`: verifies receipts scoped to that agent's tenant (cross-tenant receipt attempts return 404 `RECEIPT_NOT_FOUND`).
- `x-gateway-key`: matches `DDASHAGENT_GATEWAY_KEY` when configured; gateway callers can verify any tenant and optionally filter with `tenant_id`. Wrong/unconfigured key returns `401 INVALID_GATEWAY_KEY`.
- Owner/sandbox console cookie (same-origin mutation guard applies): verifies receipts scoped to the viewer tenant.

**Response**

- Unknown receipt, or a scoped agent/viewer asking for another tenant's receipt: `404 RECEIPT_NOT_FOUND`.
- Verification result: `200` with `{ ok: true, valid: true|false, receipt_id, reason?, action?, amount?, currency?, issued_at?, expires_at?, tenant_id? }`.
- Failure reasons when `valid: false`: `expired`, `payload_mismatch`, `invalid_signature`, `key_fingerprint_mismatch`, `unknown_tenant_key`, `action_mismatch`, `amount_mismatch`, `tenant_mismatch`.
- The runtime verifier checks: stored row payload matches signed payload, receipt expiry (default 300s), tenant public-key fingerprint, hybrid ML-DSA-65 + Ed25519 signature (both must verify), and optional action/amount/tenant constraints.

Example:

```bash
curl -sS -X POST "$BASE/api/v1/verify-receipt" \
  -H 'Content-Type: application/json' \
  -H "x-gateway-key: $DDASHAGENT_GATEWAY_KEY" \
  -d '{"receipt_id":"rcpt_...","action":"payout","amount":4500}'
```

### Owner auth and session routes

- `POST /api/auth/owner` — body `{ "secret": "..." }`. Compares the supplied secret in constant time against the owner secret (in strict production, `DDASHAGENT_OWNER_SECRET`; in local demo, env if set or the encrypted per-tenant secret). Rate-limited by client IP (default 10/min, `DDASHAGENT_RATE_LIMIT_OWNER_LOGIN`). Success sets `ag_owner` (HttpOnly, SameSite=Lax, Path=/, 24h Max-Age, Secure when `NODE_ENV=production` or the request is HTTPS) and returns `{ ok: true, owner: true, tenantName }`. Failure returns generic `401 INVALID_OWNER_SECRET`.
- `POST /api/auth/logout` — clears `ag_owner` (Max-Age 0) and returns `{ ok: true, owner: false }`.
- `GET /api/auth/session` — returns `{ ok: true, owner: boolean, tenantName, publicSandbox, sandbox?, localOwnerConvenience? }` without secrets.

### Console API summary

All console routes are tenant-scoped to the resolved viewer (`ag_owner` valid session → owner tenant; public sandbox visitor → isolated sandbox tenant).

| Route | Purpose |
| --- | --- |
| `GET /api/console/overview` | Viewer info, kill-switch state, KPIs, agents+mandates, recent decisions/audit, pending approvals, demo presets |
| `GET, POST /api/console/agents` | List agents / create agent (returns raw API key once) |
| `PATCH /api/console/agents/:id` | Update agent profile/status/signing settings |
| `POST /api/console/agents/:id/rotate-key` | Rotate API key (old hash replaced immediately; new key shown once) |
| `POST /api/console/agents/:id/signing-key` | Set request-signing requirement and Ed25519 public key |
| `GET, POST /api/console/mandates` | List mandates with signature validity / create signed mandate v1 |
| `PATCH /api/console/mandates/:id` | Create new signed mandate version |
| `POST /api/console/mandates/:id/revoke` | Revoke mandate with reason |
| `GET /api/console/approvals?status=pending|all` | List approvals (lazy expiry) |
| `POST /api/console/approvals/:id/decision` | Approve/deny approval with re-check |
| `GET /api/console/audit` | Paginated audit events (`limit`, `beforeSeq`, `eventType`) |
| `GET, POST /api/console/audit/verify` | Verify audit hash chain and checkpoints |
| `GET /api/console/audit/export?format=json|csv` | Export audit ledger with frameworks/note metadata |
| `GET, POST /api/console/kill-switch` | Read/update tenant or agent kill switches |
| `GET /api/health` | `{ ok: true, service: "ddashagent", version: "0.1.0", db: "pglite"|"pg", mode: "production"|"local-demo", time }` or `503` |

## Reason codes

Policy reason codes (`decision.reasons[].code`):

`KILL_SWITCH_ACTIVE`, `AGENT_INACTIVE`, `NO_MANDATE`, `MANDATE_EXPIRED`, `MANDATE_INACTIVE`, `MANDATE_NOT_YET_VALID`, `MANDATE_AGENT_MISMATCH`, `ACTION_NOT_ALLOWED`, `RAIL_NOT_ALLOWED`, `INVALID_AMOUNT`, `PER_TXN_CAP_EXCEEDED`, `DAILY_CAP_EXCEEDED`, `MONTHLY_CAP_EXCEEDED`, `HUMAN_APPROVAL_REQUIRED`, `HUMAN_APPROVED`, `POLICY_ALLOWED`, `APPROVAL_DENIED`, `APPROVAL_EXPIRED`.

Common API error codes: `VALIDATION_ERROR`, `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `INVALID_API_KEY`, `API_KEY_EXPIRED`, `AGENT_INACTIVE`, `TENANT_SUSPENDED`, `MISSING_API_KEY`, `MISSING_TIMESTAMP`, `STALE_TIMESTAMP`, `BAD_AGENT_SIGNATURE`, `SIGNING_KEY_NOT_CONFIGURED`, `AGENT_MISMATCH`, `REPLAY_DETECTED`, `RECEIPT_NOT_FOUND`, `INVALID_GATEWAY_KEY`, `AGENT_NOT_FOUND`, `MANDATE_NOT_FOUND`, `APPROVAL_NOT_FOUND`, `APPROVAL_NOT_PENDING`, `APPROVAL_EXPIRED`, `APPROVAL_RECHECK_FAILED`, `AUTHORIZATION_NOT_FOUND`, `CSRF_ORIGIN_REJECTED`, `OWNER_LOGIN_REQUIRED`, `INVALID_OWNER_SECRET`, `UNAUTHORIZED`, `CONFIGURATION_ERROR`, `DB_UNAVAILABLE`, `INTERNAL`.

## Cryptography details

- **Hybrid signatures**: `signHybrid`/`verifyHybrid` use ML-DSA-65 (`@noble/post-quantum/ml-dsa.js` `ml_dsa65`, FIPS 204) **and** Ed25519 (`@noble/curves/ed25519.js`). Signature object: `{ alg: "hybrid-ed25519-ml-dsa-65", ed25519: base64, mlDsa65: base64 }`. Verification requires **both** component signatures to verify; a non-matching alg or malformed key/signature fails closed.
- **Where hybrid signatures are used**: mandates (`signature` + `payload_hash`), receipts (`signature` over receipt payload), audit checkpoints.
- **Canonical JSON** (`src/lib/canonical.ts`): recursively sorted object keys, preserved array order, `undefined` object properties omitted, standard JSON string encoding, `-0` normalized to `0`, no whitespace, UTF-8 bytes. Hashing a string hashes its UTF-8 bytes directly; hashing an object canonicalizes it first.
- **Audit hash chain**: each event core includes tenant id, seq, ts, actor, event type, action, amount, decision, request/agent/mandate ids, summary, data, and `prev_hash`. `entry_hash = SHA-256(canonical core)`, `sha3_hash = SHA3-256(canonical core)`; genesis hash is `SHA-256("ddashagent:genesis:<tenantId>")`; `prev_hash` links sequentially. Every 5th event gets a checkpoint `{ seq, entryHash, signature, publicKeyFingerprint, signedAt }` hybrid-signed over `{tenantId, seq, entryHash, signedAt}`. Verification recomputes seq linkage, prev hashes, both hashes, fingerprint, and checkpoint signatures.
- **AES-256-GCM secret envelopes**: tenant signing private keys and local per-tenant owner session secret are stored as `{ v: 1, alg: "aes-256-gcm", iv, ciphertext, tag }`, base64 fields, fresh random 12-byte IV per encryption, 16-byte tag, 32-byte master key. Tampered ciphertext/tag fails decryption; wrong master key surfaces a clean `CONFIGURATION_ERROR` without leaking values.
- **API key hashing**: keys are `ag_live_` + 24 random bytes hex; only SHA-256 hash, 12-char prefix, and last 4 are stored. Verification is constant-time over the hash. Default expiry 90 days; rotation replaces the hash atomically, immediately invalidating the old key. Expired keys return `401 API_KEY_EXPIRED`; paused/revoked agents return `403 AGENT_INACTIVE`.
- **Owner session cookies**: payload `{ tenantId, role: "owner", exp }` base64url + `.` + HMAC-SHA256 base64url signature over the payload segment, verified with constant-time comparison, role check, and expiry check. HMAC secret is `DDASHAGENT_OWNER_SECRET` in strict production; local demo may fall back to the encrypted per-tenant secret.

## Environment variables

Copy `.env.example` to `.env.local` for local development or `.env` for Docker Compose. Never commit real secrets.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URI. Required in strict production; leave empty for PGlite. |
| `DDASHAGENT_PGLITE_DIR` | PGlite data directory for local demo/development (default `.pglite`). |
| `DDASHAGENT_ALLOW_LOCAL_DEMO` | Set `1` to allow embedded PGlite local demo even when `NODE_ENV=production`. Use only for demos/smoke tests. |
| `DDASHAGENT_STRICT_ENV` | Set `1` to force strict production config validation regardless of other flags. |
| `DDASHAGENT_MASTER_KEY` | Base64-encoded exactly 32-byte master key (e.g. `openssl rand -base64 32`). Required in strict production. |
| `DDASHAGENT_OWNER_SECRET` | Owner console secret, minimum 32 characters in strict production (e.g. `openssl rand -base64 48`). |
| `DDASHAGENT_PUBLIC_SANDBOX` | `1` exposes isolated public sandbox tenant; `0` disables in production (requires owner login); production default is enabled, local default is owner convenience. |
| `DDASHAGENT_REQUIRE_AGENT_SIGNATURES` | Set `1` to require Ed25519 request signatures for all agents. |
| `DDASHAGENT_GATEWAY_KEY` | Optional shared key accepted as `x-gateway-key` for `/api/v1/verify-receipt`. |
| `DDASHAGENT_RATE_LIMIT_AUTHORIZE` | Requests/minute per actor key for authorize (default 120). |
| `DDASHAGENT_RATE_LIMIT_VERIFY_RECEIPT` | Requests/minute (default 60). |
| `DDASHAGENT_RATE_LIMIT_STATUS` | Requests/minute (default 120). |
| `DDASHAGENT_RATE_LIMIT_CONSOLE_READ` | Requests/minute (default 300). |
| `DDASHAGENT_RATE_LIMIT_CONSOLE_WRITE` | Requests/minute (default 120). |
| `DDASHAGENT_RATE_LIMIT_OWNER_LOGIN` | Owner login attempts/minute per IP (default 10). |
| `NEXT_TELEMETRY_DISABLED` | Set `1` to disable Next.js telemetry (CI/Docker). |
| `DDASHAGENT_TEST` | Set `1` for tests (forces in-memory PGlite and test master key; also disables production strict mode unless `DDASHAGENT_STRICT_ENV=1`). |

### Strict production configuration mode

`isStrictProduction()` is true when:

- `DDASHAGENT_STRICT_ENV=1` (always wins), or
- `DDASHAGENT_ALLOW_LOCAL_DEMO` is not `1` and `DDASHAGENT_TEST` is not `1` and (`NODE_ENV=production` or `DATABASE_URL` is set).

In strict mode, DB-backed routes/scripts refuse to start unless `DATABASE_URL` is present, `DDASHAGENT_MASTER_KEY` is valid base64 decoding to exactly 32 bytes, and `DDASHAGENT_OWNER_SECRET` is at least 32 characters. The thrown `ConfigError` names missing/invalid variable names only, never their values. Local demo mode (`NODE_ENV !== "production"` without `DATABASE_URL`, `DDASHAGENT_TEST=1`, or `DDASHAGENT_ALLOW_LOCAL_DEMO=1`) may auto-generate `<DDASHAGENT_PGLITE_DIR>/master.key`. `GET /api/health` reports `mode: "production" | "local-demo"` and returns 503 if DB/config is unavailable.

## Production deployment (PostgreSQL / Docker)

1. Create `.env` from `.env.example` and set at least:
   - `POSTGRES_PASSWORD` (used by Docker Compose)
   - `DDASHAGENT_MASTER_KEY=$(openssl rand -base64 32)`
   - `DDASHAGENT_OWNER_SECRET=$(openssl rand -base64 48)` (≥32 chars)
   - `DATABASE_URL` is composed automatically by `docker-compose.yml`; for non-Docker deployments set it explicitly.
2. Build and start:

```bash
docker compose up --build -d
docker compose ps
curl -fsS http://localhost:3000/api/health
```

`docker-compose.yml` runs `postgres:16-alpine` with a healthcheck and volume, and the app service with `depends_on: condition: service_healthy`. The Dockerfile is multi-stage (Node 20 Alpine: deps → build → runner), uses Next.js standalone output, runs as a non-root `nextjs` user, copies `public`, `.next/standalone`, `.next/static`, `migrations`, `scripts`, and package files, exposes port 3000, and defines a `/api/health` healthcheck.

Migrations run automatically and idempotently on the first DB-backed request (`migrate()` checks/applies `migrations/*.sql` and records versions in `schema_migrations`). For deterministic provisioning against PostgreSQL before exposing traffic, run from a build/dev environment with `DATABASE_URL` set:

```bash
npm run migrate   # applies migrations and records schema_migrations
npm run seed      # optional: seeds demo owner workspace (do not run for real data)
```

Use HTTPS in production. Owner/session cookies are marked `Secure` whenever `NODE_ENV=production` or the request is HTTPS (`x-forwarded-proto: https` / `https:` URL); terminate TLS at a trusted proxy. Do not set `DDASHAGENT_PUBLIC_SANDBOX=0` unless you want the console/API to require owner sign-in instead of sandbox fallback.

## Owner auth and public sandbox isolation

- `resolveViewer` checks the `ag_owner` cookie first; a valid owner session resolves to the owner tenant with `isOwner: true` and automatically ensures the owner demo seed exists.
- With no valid owner cookie: if public sandbox mode is active (`DDASHAGENT_PUBLIC_SANDBOX=1`, or production/strict default with flag not `0`), a random UUID is bound to `ag_sandbox` (HttpOnly, SameSite=Lax, Path=/, 7 days, Secure when production/HTTPS) and a separate sandbox tenant (`kind: "sandbox"`, slug `sandbox-<uuid>`) is seeded. Each cookie maps to its own tenant; agents, mandates, approvals, velocity, receipts and audit chains are isolated. Owner data is never returned to sandbox viewers.
- Local demo default (`DDASHAGENT_PUBLIC_SANDBOX` unset/not `0`, not production, not strict) resolves directly to the owner tenant for convenience; set `DDASHAGENT_OWNER_SECRET` and use the sign-in modal to test explicit sessions, or `DDASHAGENT_PUBLIC_SANDBOX=1` to test the sandbox.
- Production/strict with `DDASHAGENT_PUBLIC_SANDBOX=0` and no owner cookie returns `401 OWNER_LOGIN_REQUIRED` instead of exposing owner data.

## Testing and verification

```bash
npm run lint    # tsc --noEmit
npm test        # all node:test suites with DDASHAGENT_TEST=1 (in-memory PGlite)
npm run build   # production build
```

The test suite covers hybrid crypto/envelopes, canonical JSON, schema/migration matching + `schema_migrations`, policy engine rules, runtime authorization/replay/velocity/approvals/receipts, audit chain tamper detection and checkpoints, API auth (expiry/rotation/signatures/timestamps), nonce replay, config strict/local modes and secret hygiene, owner cookie sign/verify/tamper/expiry/logout + login routes, public sandbox isolation, CSRF origin helper, gateway-key receipt verification, concurrent daily-cap safety, and approval expiry/re-check failures. CI (`.github/workflows/ci.yml`) runs `npm ci`, lint, tests, and build on Node 20 with no repository secrets.

Optional local benchmark (`npm run bench`) measures in-process `authorizeRequest` latency over 50 iterations with warmup on file-backed local PGlite. One measured run on this development machine gave p50 11.25 ms, p95 16.19 ms, p99 21.52 ms (mean 11.48 ms, max 21.52 ms). This is a single-machine local measurement, not an HTTP or production SLA claim; re-run the script for your environment.

### Screenshots

Captured from the running console at desktop 1440×900 and mobile 390×844:

![Overview](docs/screenshots/overview.png)

![API Playground](docs/screenshots/playground.png)

![Approvals](docs/screenshots/approvals.png)

![Audit Ledger](docs/screenshots/audit.png)

![Mobile overview](docs/screenshots/mobile-overview.png)

## Security limitations and threat model

Read [SECURITY.md](SECURITY.md) for disclosure guidance and the full threat model. Key limitations:

- **Not certified core-banking software.** No regulatory certification, legal mandate, or production suitability is claimed. RBI responsible-AI guidance and MeitY consultation materials are voluntary/non-prescriptive inputs; DDASHAGENT's audit export explicitly states it is not a compliance certification, regulatory filing, or legal attestation.
- **Gateway enforcement is required.** DDASHAGENT decides; it does not move money. Your gateway/rail integration must enforce `decision === "ALLOW"`, require and verify a short-lived signed receipt (`/api/v1/verify-receipt`), reject anything else, and protect the gateway key/API keys.
- **Before live funds**: use HSM/KMS-backed key management and rotation, obtain an independent penetration test and threat-model review, complete rail integration and reconciliation testing, add shared rate limiting, and follow applicable RBI/MeitY/legal guidance for your entity.
- **In-memory rate limits** are single-instance only and reset on restart; they do not coordinate across replicas.
- **Local login caveats**: local demo defaults to owner convenience and automatic `.pglite/master.key`; never expose that mode to untrusted networks. Owner auth is a single shared secret (no accounts/MFA/RBAC); front it with SSO/VPN/proxy in production.
- **Seeded demo data** is fabricated; do not treat it as real customer, mandate, or audit records.
- **Database integrity**: hash chains/checkpoints detect row tampering in the database, not full host/database rollback or compromise. Export checkpoints/audit logs to immutable external storage for stronger guarantees.
- **Embedded PGlite** is single-node local storage; production requires PostgreSQL, backups, monitoring, and operational controls.
- **Agent request signatures** are Ed25519 over the canonical JSON body only; timestamps and headers are checked separately and transport security (TLS) is required. Hybrid ML-DSA-65 + Ed25519 is used for mandates, receipts, and audit checkpoints.

## License and credits

Licensed under the Apache License, Version 2.0. Copyright 2026 Debasish Dash. See [LICENSE](LICENSE).

Built with Next.js 15, React 19, TypeScript, `@electric-sql/pglite`, `pg`, `zod`, and the `@noble` cryptography libraries (`@noble/curves`, `@noble/hashes`, `@noble/post-quantum`).
