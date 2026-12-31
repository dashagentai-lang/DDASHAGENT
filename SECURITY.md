# Security

DDASHAGENT is an authorization control plane for autonomous AI agents. It is a
reference implementation and is **not** a certified core-banking system. Do not
connect it to live payment rails or real customer funds without the controls
listed under "Limitations and pre-production requirements" below.

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the repository maintainer
(Debasish Dash) through the repository's private security advisory channel or
direct maintainer contact. Do not open a public issue with exploit details,
secrets, or production data. Include the affected route/module, reproduction
steps, and impact. Please allow reasonable time for triage and a coordinated
fix before public disclosure.

## Threat model (implemented controls)

- **Agent authentication**: API keys are random 256-bit bearer secrets stored
  only as SHA-256 hashes with a 90-day default expiry and immediate rotation
  invalidation. Optional per-agent Ed25519 request signatures cover the
  canonical JSON request body, with a ±120-second timestamp window and
  single-use request-id nonces (10-minute TTL).
- **Replay and double-spend**: request nonces are claimed only after successful
  agent authentication. Duplicate `request_id` values return the stored
  authorization idempotently; a duplicate with no stored authorization returns
  409 `REPLAY_DETECTED`. Daily velocity reservation runs in a transaction with
  a row lock (`SELECT ... FOR UPDATE`).
- **Policy enforcement**: deterministic evaluation of kill switches, agent
  status, mandate status/validity, allowed actions/rails, per-transaction,
  daily and monthly caps, and human-approval rules. A human approval never
  overrides a block; approvals are re-checked on decision.
- **Tenant isolation**: every console and gateway query is scoped by tenant.
  Public sandbox visitors receive an isolated, seeded sandbox tenant bound to
  an opaque HttpOnly cookie. Owner sessions use HMAC-SHA256 signed cookies
  with constant-time verification and expiry.
- **Audit integrity**: hash-chained events using SHA-256 and SHA3-256 with
  hybrid ML-DSA-65 + Ed25519 signed checkpoints every 5 events. Verification
  detects modified rows and invalid checkpoints.
- **Secret handling**: tenant private keys and local owner-session secrets are
  stored in AES-256-GCM envelopes under a 32-byte master key. Production strict
  mode requires the master key and owner secret from environment variables and
  refuses to start DB-backed code without them. Logs and API errors do not
  include secret values or stack traces.
- **Browser CSRF**: console mutations use same-origin HttpOnly `SameSite=Lax`
  cookies and reject cross-site `Origin`/`Sec-Fetch-Site` mutations with 403.
  No wildcard CORS headers are emitted.

## Limitations and pre-production requirements

- **Not certified / not legal advice**: this project is not certified for
  core-banking, payment aggregation, or regulated lending. References to RBI
  responsible-AI guidance and MeitY AI-governance consultation are technical
  mapping notes only; those materials are voluntary/non-prescriptive guidance
  or consultation inputs, not a mandate, and DDASHAGENT claims no compliance
  certification.
- **Gateway integration**: the calling gateway or payment rail must enforce
  `decision === "ALLOW"`, require a valid short-lived signed receipt, verify it
  via `/api/v1/verify-receipt`, and never act on an unverified decision. DDASHAGENT
  does not itself move money.
- **Key management**: production deployments should wrap or replace the
  environment master key with an HSM/KMS-backed key lifecycle, rotate secrets,
  and protect the database with least privilege and backups.
- **Independent assessment**: obtain an independent penetration test, threat
  model review, and rail integration certification before handling live funds.
- **Rate limiting**: rate limits are sliding-window in-memory counters. They are
  per-process only and do not coordinate across multiple instances; use a
  shared limiter (e.g. Redis/gateway) in horizontally scaled deployments.
- **Local demo login**: when `DDASHAGENT_PUBLIC_SANDBOX` is unset and
  `NODE_ENV !== "production"`, the local console defaults to owner convenience
  without a login, and the local master key may be auto-generated in
  `DDASHAGENT_PGLITE_DIR`. Do not expose that mode to untrusted networks.
- **Shared owner secret**: owner auth is a single shared secret with no user
  accounts, MFA, or RBAC. Put the console behind SSO/VPN or an auth proxy for
  production operator use.
- **Embedded database**: PGlite is single-node local storage for demos and
  tests. Production requires PostgreSQL and operational backups/monitoring.
- **Audit threat model**: hash chains and checkpoints detect database-row and
  checkpoint tampering, but an attacker with full host/database control could
  roll back or replace the entire database. Export checkpoints/audit logs to
  immutable external storage for stronger guarantees.
- **Request signatures**: agent request signatures are Ed25519 over the
  canonical request body only; headers and timestamp are checked separately and
  must be transported over TLS. Hybrid ML-DSA-65 + Ed25519 is used for
  mandates, receipts, and audit checkpoints.
- **Seeded data**: all agents, mandates, balances, approvals, and audit events
  created by `scripts/seed.ts` are fabricated demo data, not real customer or
  institutional records.
