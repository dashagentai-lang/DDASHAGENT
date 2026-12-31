Continue **AgentGuard** in this directory. Inspect Milestone 1–2 code first; do not read/copy other folders. Keep Next.js 15 + TS, PGlite/pg adapter, genuine hybrid crypto.

## Milestone 3 — policy engine, runtime orchestration, audit chain, tenant isolation, registry and seed data

### `src/lib/engine.ts` — deterministic policy evaluator (pure, no DB)
- Types: `PolicyAgent`, `PolicyMandate`, `KillSwitchState { tenantActive, agentActive, reasons }`, `PolicyContext { now, todaySpent, todayCount, monthSpent?, approval?: { id, status, action, amount, expiresAt } }`, `Decision = "ALLOW" | "PAUSE" | "BLOCK"`, `Reason { code, message }`, `PolicyResult { decision, reasons, riskTier, policyVersion, requiresApproval }`.
- `evaluateAuthorization(request, { agent, mandate, killSwitches, context })` deterministic order and clear reason codes:
  1. kill switch (agent or tenant active) → **BLOCK** `KILL_SWITCH_ACTIVE` (include switch reason if any).
  2. agent missing/status not `active` → **BLOCK** `AGENT_INACTIVE`.
  3. no mandate → **BLOCK** `NO_MANDATE`; mandate status != active → **BLOCK** `MANDATE_INACTIVE`; valid_from in future → **BLOCK** `MANDATE_NOT_YET_VALID`; valid_until past → **BLOCK** `MANDATE_EXPIRED` (treat expired status too); mandate.agent_id mismatch → **BLOCK** `MANDATE_AGENT_MISMATCH`.
  4. action not in `allowed_actions` → **BLOCK** `ACTION_NOT_ALLOWED`.
  5. rail provided and `allowed_rails` non-empty and rail not allowed → **BLOCK** `RAIL_NOT_ALLOWED`.
  6. amount < 0 → **BLOCK** `INVALID_AMOUNT`; amount > per_txn_cap → **BLOCK** `PER_TXN_CAP_EXCEEDED`.
  7. daily cap: `todaySpent + amount > daily_cap` → **BLOCK** `DAILY_CAP_EXCEEDED` (mention remaining headroom).
  8. monthly cap if finite: `monthSpent + amount > monthly_cap` → **BLOCK** `MONTHLY_CAP_EXCEEDED`.
  9. human approval required if: action in `require_human_actions`, OR amount > `approval_threshold` (when threshold is finite; note threshold 0 means any positive/any action? define: approval required when `amount > approval_threshold` and amount > 0; threshold null/undefined means disabled; if require_human_actions includes action always require).
     - If a valid approved `context.approval` matches same action & amount and not expired → **ALLOW** with reason `HUMAN_APPROVED` (still earlier blocks stand; approval never overrides kill-switch/revoked mandate/caps).
     - Else if required → **PAUSE** `HUMAN_APPROVAL_REQUIRED` (requiresApproval true).
  10. Otherwise **ALLOW** `POLICY_ALLOWED`.
- `evaluateAuthorization` MUST NOT allow an approval to bypass kill-switch/mandate/caps/action restrictions. Return all applicable BLOCK reasons (collect, not just first) but decision hierarchy BLOCK > PAUSE > ALLOW. `riskTier` from mandate (LOW/MEDIUM/HIGH).
- Also export `isActionSensitive(action)` and `ACTION_CATALOG` metadata for UI (refund, payout, disburse_loan, kyc_override, change_credit_limit, credit_limit_increase, update_bank_account, send_collections_message, close_account, write_off, settle_account, verify_identity, request_document) with label/description/risk.

### `src/lib/tenant.ts` — tenant keys, master key, owner sessions
- Master key resolution: `getMasterKey()` uses `AGENTGUARD_MASTER_KEY` (base64 32 bytes) when set; in `AGENTGUARD_TEST=1` use a deterministic test key; in local dev when unset generate a random 32-byte key once and persist to `.pglite/master.key` (0600; ensure gitignored) so tenant keys remain decryptable across restarts. Production (NODE_ENV=production, no test) must **refuse** to mint/store with missing/invalid `AGENTGUARD_MASTER_KEY` when `AGENTGUARD_PRODUCTION_STRICT=1` or DATABASE_URL set — implement `assertProductionConfig()` in a production milestone; here provide `getMasterKey()` and clear error.
- `generateTenantKeys(tenantId)` → hybrid signing keypair + owner session HMAC secret; `storeTenantSecrets(tx, tenantId, material)` encrypts private signing keys and session secret with AES-256-GCM envelope and stores in `tenant_secrets`; `getTenantKeyMaterial(tenantId)` decrypts; `getTenantPublicKeys(tenantId)`. Never log/expose private keys via API. Cache per process optionally but support rotation invalidation.
- `ensureTenant({slug,name,kind})`: create or fetch; for owner tenant slug `owner` name `BFSI Workspace`; sandbox per visitor `sandbox-<id>`.
- Owner session: HMAC-SHA256 signed cookie value (e.g. `base64url(payload).base64url(sig)` with payload `{tenantId, role:"owner", exp}` default 24h); exports `createOwnerSessionCookie(tenantId)`, `verifyOwnerSession(cookieValue)`, cookie names (`ag_owner`, `ag_sandbox`), helpers to build Set-Cookie strings; owner secret from env `AGENTGUARD_OWNER_SECRET` or tenant stored secret for local/demo (if env absent in local, use per-tenant secret; production strict env later).
- Constants `OWNER_TENANT_SLUG = "owner"`; sandbox TTL 7 days.

### `src/lib/audit.ts` — tamper-evident audit ledger
- `appendAuditEvent(tx, tenantId, event)`:
  - event shape `{ actorType, actorId, eventType, action?, amount?, decision?, requestId?, agentId?, mandateId?, summary, data? }`.
  - per-tenant `seq` starting at 1; lock last row (SELECT ... ORDER BY seq DESC LIMIT 1 FOR UPDATE) inside transaction; canonical entry payload includes tenantId, seq, ts (ISO), all event fields, data, prevHash (genesis = 64 zeros or sha256("agentguard:genesis:"+tenantId)); compute `entryHash = sha256Hex(canonicalBytes(entryCore))` and `sha3Hash = sha3_256Hex(...)`; insert audit_events row.
  - At every `CHECKPOINT_EVERY` = 1? Use every 5 events and always on critical decisions (ALLOW/BLOCK/PAUSE maybe every event signs? Performance fine for demo; choose checkpoint every event? Original says each checkpoint signed; let's sign every 10th event and on explicit checkpoint; simpler ensure sign every event? Hybrid ML-DSA signing every event is costly but small scale; original maybe signed checkpoints only. Use every 5th seq and on `writeAuditCheckpoint(tx, tenantId)`; checkpoint signature object `{seq, entryHash, signature, publicKeyFingerprint, signedAt}` stored in audit row's `checkpoint_signature` column. Verification of chain: recompute each entry hash & sha3 & prev links; for checkpoint rows verify hybrid signature with tenant public keys; returns `{ok, entries, checkpoints, errors[]}`.
  - Export `appendAuditEvent`, `writeAuditCheckpoint(tx, tenantId)`, `verifyAuditChain(tenantId, { tx? })`, `listAuditEvents(tenantId, {limit, beforeSeq?, eventType?})` newest first with pagination helper, `exportAudit(tenantId, format "json"|"csv")` with framework fields `["RBI/2026-27/327","MeitY Dec 2026 Consultation"]` — but no fake compliance claims; include metadata `generatedAt`, `tenant`, `note`.
  - Sequence type bigserial? Use bigint column and app seq computed; handle PG bigint strings by parsing to number.

### `src/lib/registry.ts` — agents, mandates, API keys
- Agent CRUD scoped to tenant: `listAgents(tenantId)`, `getAgentById`, `createAgent(tenantId, input)` generates raw API key via crypto `generateApiKey("ag_live_")`, stores only hash/prefix/last4 + expiry default 90 days + rotated_at; returns `{ agent, apiKey }` (raw key shown once); `rotateAgentKey(tenantId, agentId, expiresInDays=90)` returns new raw key + updated agent, updates expiry/rotated; `setAgentStatus(tenantId, agentId, status)`, `updateAgentRequestSignature(tenantId, agentId, {required, publicKey?})` (Ed25519 base64) for signed agent requests.
- Mandates: `createMandate(tenantId, input)` — build canonical mandate payload (stable fields excluding signature), compute payload hash, hybrid-sign with tenant signing private key, store signature+hash; validate agent belongs to tenant; returns mandate. Same for `updateMandate` (version+1, re-sign, deactivate old signature? keep row version), `revokeMandate(tenantId, id, reason)`, `verifyMandateSignature(mandate)` using tenant public keys + canonical payload recreated from stored fields; `listMandates(tenantId, {agentId?, status?})`, `getMandateById`.
- `ensureSignedMandates` helper for seed.
- Never return raw API keys after creation.

### `src/lib/runtime.ts` — authorization runtime orchestration
- `authorizeRequest(input)` high-level function used by API routes/actions:
  inputs `{ tenantId, agentId?, requestId, action, amount, currency="INR", rail?, counterparty?, description?, metadata?, operator?: { actorType:"owner"|"agent"|"operator", actorId }, skipReplayCheck?, now? }`.
  Steps in a single transaction (use db adapter `tx`):
  1. Resolve agent by tenant+agentId (for operator demo, allow agentId required; if missing → BLOCK? Validate route later).
  2. Replay / existing decision: look up authorization by `(tenant_id, agent_id, request_id)`; if exists: return existing result (decision, reasons, receipt if any, approval if pending) without new side effects; if existing was PAUSE and an approval for it is now approved, return updated ALLOW + receipt (if approval execution already issued receipt); if still pending return PAUSE again.
  3. Load mandate (latest active? Use active mandate for agent; if multiple pick most recent active/valid; pass to engine), kill switches (tenant/agent scope active), any approval for this `request_id`/agent/action/amount (approved & not expired), today's daily_velocity row (or 0), month spend (sum authorizations ALLOW for current month).
  4. Call `evaluateAuthorization` with `context.approval`.
  5. Write authorization row with decision/reasons/receipt_id placeholder; write audit event `authorization.evaluated` with summary/reasons/data.
  6. If **ALLOW**: atomically increment `daily_velocity` row (INSERT ... ON CONFLICT DO UPDATE with row lock; verify daily cap again? engine already checked; use transaction), create signed receipt (`issueReceipt`) with TTL default 300s; update authorization receipt_id; audit `receipt.issued`; return `{ decision:"ALLOW", proceed:true, authorizationId, reasons, receipt, approval:null }`.
  7. If **PAUSE**: create or reuse pending approval row for this authorization/request_id with expires_at now+15min; audit `approval.requested`; return `{ decision:"PAUSE", proceed:false, authorizationId, reasons, approvalId, expiresAt, receipt:null }`.
  8. If **BLOCK**: audit `authorization.blocked`; return `{ decision:"BLOCK", proceed:false, authorizationId, reasons }`.
- `decideApproval({tenantId, approvalId, decision:"approve"|"deny", operator, reason})`:
  - In transaction lock approval; must be pending; if `expires_at <= now` → mark expired, audit, return error `expired`; re-check mandate/agent/kill-switch/caps/velocity using engine (with approval treated approved for matching action/amount but still respecting caps/kill-switch); if fail → mark denied/expired? mark approval `denied` or `expired` with reason and update pending authorization to BLOCK, audit `approval.recheck_failed`; return error conflict with reasons.
  - If approve and checks pass: lock/update daily_velocity, issue receipt, update authorization decision ALLOW + receipt_id + reasons (`HUMAN_APPROVED` etc), update approval status approved/decided_by/decided_at, audit `approval.approved` + `receipt.issued`; return `{ ok:true, approval, authorization, receipt }`.
  - If deny: update approval denied, authorization BLOCK with reason `APPROVAL_DENIED`, audit; return result.
  - Approval expiry: `expireStaleApprovals(tenantId, now?)` marks pending past expiry expired + associated authorizations BLOCK? call lazily in list/decide.
- `verifyReceipt(input)`:
  - accepts `{receipt_id, action?, amount?}` (and optionally full receipt object with signature? verify by DB lookup for API simplicity); load receipt; verify expiry (now <= expires_at; return `{ok:false, reason:"expired"}`), recompute canonical payload (stored payload fields), `verifyHybrid(payload, signature, tenantPublicKeys)`; optionally match action/amount; return `{ok:true, receipt_id, valid:true, action, amount, expires_at, tenant_id}` or `{ok:false, valid:false, reason}`; do not leak private data.
- `issueReceipt(tx, ...)` helper signs canonical payload with tenant signing key; receipt id `rcpt_<random>`; expires 300s (configurable).
- Daily velocity helpers: `reserveDailyVelocity(tx, tenantId, agentId, amount, now)`, `getDailyVelocity`, monthSpent; use row-level lock (`SELECT ... FOR UPDATE` / upsert) and throw typed `VelocityExceeded` if cap; but engine pre-checked; production hardening later will make atomic robust; implement now.
- `compare/serialize` results to plain JSON for API and UI; never expose private keys.

### `src/lib/seed.ts` — seeded demo tenant
- `ensureSeeded()` idempotent (checks owner tenant existence); creates owner tenant + keys + **4 BFSI agents** with signed mandates + historical audit events + **2 pending approvals**:
  - Agents & mandates (invent realistic names, descriptions, actions and caps; include these exact demo behaviors):
    1. **Payouts Disbursal Agent** (`kind:"payouts"`) — allowed `payout`, `issue_refund`, `disburse_loan`; per_txn_cap 50,000; daily_cap 200,000; monthly_cap 1,500,000; approval_threshold 10,000; require_human_actions `["issue_refund","disburse_loan"]`; risk HIGH; so `issue_refund ₹18,000` → **PAUSE**; `payout ₹4,500` → **ALLOW**.
    2. **KYC Re-verification Agent** (`kind:"kyc"`) — allowed `request_document`, `verify_identity`, `update_customer_profile`; per_txn_cap 0; approval_threshold 0? require_human `["update_customer_profile"]`; risk MEDIUM; `kyc_override` → **BLOCK** ACTION_NOT_ALLOWED.
    3. **Credit Underwriting Agent** (`kind:"underwriting"`) — allowed `credit_limit_change`, `credit_limit_increase`, `disburse_loan`; per_txn_cap 100,000; daily_cap 400,000; approval_threshold 50,000; risk HIGH; `credit_limit_change ₹75,000` → **PAUSE**; `credit_limit_change ₹20,000` → **ALLOW**.
    4. **Collections Voice Agent** (`kind:"collections"`) — allowed `send_collections_message`, `settle_account`, `payment_reminder`, `issue_refund`; per_txn_cap 25,000; daily_cap 100,000; approval_threshold 15,000; require_human `["issue_refund"]`; risk MEDIUM.
  - Create 12–18 historical audit events across last 7 days with plausible actions/decisions (some ALLOW, PAUSE, BLOCK, approval requested/approved) hash-chained & signed checkpoints; create 2 pending approvals e.g. `issue_refund ₹18,000` for Payouts Disbursal Agent and `credit_limit_change ₹75,000` for Credit Underwriting Agent (with linked pending authorization rows, expiry +15min from seed time). Historical events should not consume current daily velocity? Seed daily_velocity for today maybe 0 so demo actions work cleanly; or small amount? Keep today spent 0 for Payouts so `payout 4,500` allows; pending approval shouldn't count until approved. Good.
  - Provide `getSeedDemo()` maybe list sample scenarios for UI later.
- `ensureSandboxTenant(sandboxId)`: creates isolated tenant with same seed dataset (fresh per visitor; use unique slug `sandbox-<id>`, keys & seed copy); data isolation must be rigorous.

### `src/lib/access.ts` — viewer/owner access and demo helpers
- `getOwnerSession(request)` / `requireOwner(request)` using tenant.ts cookies; `resolveViewer(request)`:
  - If valid owner cookie → owner tenant.
  - Else if public sandbox mode (`AGENTGUARD_PUBLIC_SANDBOX=1` or production) → get/create visitor sandbox tenant keyed by `ag_sandbox` cookie value (UUID); set cookie via response header helper; ensureSandboxTenant; `isOwner:false`.
  - Else local demo convenience: owner tenant, `isOwner:true` (so local console works immediately).
- Export helpers to attach cookies on NextResponse; `assertOwner`.
- `src/lib/demo.ts` — demo action presets with `{label, description, action, amount, agentName}` for UI/API playground (refund 18000, payout 4500, kyc_override, credit_limit_change 75000, send_collections_message 0, etc.).

### Tests
- `tests/engine.test.ts`: pure evaluator: allow within caps; block kill switch; revoked/expired/future mandate; action/rail not allowed; per-txn/daily/monthly cap; approval threshold & require_human_actions; valid approval allows only if still within caps; approval cannot override kill switch; risk tier/policy version; multiple block reasons; 0 amount action.
- `tests/audit.test.ts`: using in-memory PGlite + real tenant keys/test master key: append 12 events → seq starts 1, prev hash linkage correct, verifyAuditChain ok, tamper event in DB → verify fails; checkpoint signature verified; export JSON/CSV includes frameworks metadata.
- `tests/runtime.test.ts`: seed owner tenant; issue_refund 18000 for payouts → PAUSE with pending approval; reject/deny → BLOCK; approve another request: create pause then decideApproval approve → re-check passes, velocity reserved, signed receipt, verifyReceipt ok; tampered receipt/expired receipt fails; kill switch blocks even with approved request; daily cap blocks after spend; replay same request_id returns same decision and doesn't double-spend; idempotent seed; sandbox tenant isolation (separate tenant data).
- Ensure `npm test` all pass, `npm run lint`, `npm run build` pass. Run quick smoke with `tsx` script invoking runtime seed + authorize (maybe covered by tests). Final report: modules, seeded agents/mandates, tests count, what next (API routes + console wiring).
