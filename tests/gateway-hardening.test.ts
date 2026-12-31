import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  authenticateAgentKey,
  authenticateAgentRequest,
  verifyAgentRequestSignature,
} from "../src/lib/auth.js";
import { canonicalBytes } from "../src/lib/canonical.js";
import {
  base64Decode,
  base64Encode,
  generateMasterKey,
} from "../src/lib/crypto.js";
import { json, migrate, query, resetForTests } from "../src/lib/db.js";
import { claimNonce } from "../src/lib/nonces.js";
import {
  createAgent,
  createMandate,
  rotateAgentKey,
  setAgentStatus,
  updateAgentRequestSignature,
  type Agent,
} from "../src/lib/registry.js";
import {
  authorizeRequest,
  decideApproval,
  getAuthorizationByRequestId,
  getDailyVelocity,
  listApprovals,
  verifyReceipt,
} from "../src/lib/runtime.js";
import { ensureTenant } from "../src/lib/tenant.js";
import { verifyAuditChain } from "../src/lib/audit.js";
import { POST as authorizeRoute } from "../src/app/api/v1/authorize/route.js";
import { POST as verifyReceiptRoute } from "../src/app/api/v1/verify-receipt/route.js";

process.env.AGENTGUARD_TEST = "1";

let tenantId: string;
let agent: Agent;
let apiKey: string;

const ENV_KEYS = [
  "AGENTGUARD_REQUIRE_AGENT_SIGNATURES",
  "AGENTGUARD_GATEWAY_KEY",
  "AGENTGUARD_OWNER_SECRET",
  "AGENTGUARD_PUBLIC_SANDBOX",
] as const;
type Snapshot = Record<string, string | undefined>;
let snapshot: Snapshot;

beforeEach(async () => {
  snapshot = {};
  for (const key of ENV_KEYS) snapshot[key] = process.env[key];
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.AGENTGUARD_TEST = "1";
  await resetForTests();
  await migrate();
  const tenant = await ensureTenant({ slug: "gateway-test", kind: "owner" });
  tenantId = tenant.id;
  const created = await createAgent(tenant.id, {
    name: "Gateway Test Agent",
    kind: "payouts",
  });
  agent = created.agent;
  apiKey = created.apiKey;
  await createMandate(tenantId, {
    agent_id: agent.id,
    name: "Gateway Test Mandate",
    allowed_actions: ["payout", "issue_refund"],
    allowed_rails: [],
    per_txn_cap: 50_000,
    daily_cap: 100_000,
    monthly_cap: null,
    approval_threshold: 10_000,
    require_human_actions: ["issue_refund"],
    risk_tier: "HIGH",
    status: "active",
  });
});

afterEach(async () => {
  await resetForTests();
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else process.env[key] = snapshot[key];
  }
});

async function authorizeBody(requestId: string, amount = 4_500) {
  return {
    request_id: requestId,
    action: "payout",
    amount,
    currency: "INR",
  };
}

function agentRequest(body: unknown, headers: Record<string, string>) {
  return new Request("http://localhost/api/v1/authorize", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test("API keys default to 90 days, rotation invalidates the old key, and paused/revoked fail clearly", async () => {
  const createdExpires = Date.parse(agent.api_key_expires_at ?? "");
  const createdMs = Date.parse(agent.created_at);
  assert.ok(Number.isFinite(createdExpires));
  assert.equal(createdExpires - createdMs, 90 * 24 * 60 * 60 * 1000);

  const rotated = await rotateAgentKey(tenantId, agent.id);
  assert.ok(rotated);
  assert.notEqual(rotated!.apiKey, apiKey);
  const rotatedExpires = Date.parse(rotated!.agent.api_key_expires_at ?? "");
  const rotatedAt = Date.parse(rotated!.agent.api_key_rotated_at);
  assert.equal(rotatedExpires - rotatedAt, 90 * 24 * 60 * 60 * 1000);

  const oldKey = await authenticateAgentKey(apiKey);
  assert.equal(oldKey.ok, false);
  if (!oldKey.ok) assert.equal(oldKey.code, "INVALID_API_KEY");

  const newKey = await authenticateAgentKey(rotated!.apiKey);
  assert.equal(newKey.ok, true);

  await setAgentStatus(tenantId, agent.id, "paused");
  const paused = await authenticateAgentKey(rotated!.apiKey);
  assert.equal(paused.ok, false);
  if (!paused.ok) {
    assert.equal(paused.status, 403);
    assert.equal(paused.code, "AGENT_INACTIVE");
  }

  await setAgentStatus(tenantId, agent.id, "revoked");
  const revoked = await authenticateAgentKey(rotated!.apiKey);
  assert.equal(revoked.ok, false);
  if (!revoked.ok) assert.equal(revoked.code, "AGENT_INACTIVE");
});

test("required signatures reject missing key configuration and bad signatures", async () => {
  process.env.AGENTGUARD_REQUIRE_AGENT_SIGNATURES = "1";
  const body = await authorizeBody("req_sig_required_001");
  const timestamp = String(Date.now());

  const unconfiguredReq = agentRequest(body, {
    "x-agent-key": apiKey,
    "x-agent-timestamp": timestamp,
  });
  const unconfigured = await authenticateAgentRequest(unconfiguredReq, body);
  assert.equal(unconfigured.ok, false);
  if (!unconfigured.ok) {
    assert.equal(unconfigured.status, 403);
    assert.equal(unconfigured.code, "SIGNING_KEY_NOT_CONFIGURED");
  }

  const keypair = ed25519.keygen();
  const publicKey = base64Encode(keypair.publicKey);
  const updated = await updateAgentRequestSignature(tenantId, agent.id, {
    required: false,
    publicKey,
  });
  assert.equal(updated?.request_signing_public_key, publicKey);

  const signature = base64Encode(
    ed25519.sign(canonicalBytes(body), keypair.secretKey),
  );
  const good = await authenticateAgentRequest(
    agentRequest(body, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": timestamp,
      "x-agent-signature": signature,
    }),
    body,
  );
  assert.equal(good.ok, true);

  const missing = await authenticateAgentRequest(
    agentRequest(body, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": timestamp,
    }),
    body,
  );
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, "BAD_AGENT_SIGNATURE");

  const flippedBytes = base64Decode(signature);
  flippedBytes[0] ^= 0xff;
  const flipped = base64Encode(flippedBytes);
  const bad = await authenticateAgentRequest(
    agentRequest(body, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": timestamp,
      "x-agent-signature": flipped,
    }),
    body,
  );
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, "BAD_AGENT_SIGNATURE");

  assert.equal(
    verifyAgentRequestSignature(publicKey, { ...body, amount: 4_501 }, signature),
    false,
  );

  delete process.env.AGENTGUARD_REQUIRE_AGENT_SIGNATURES;
  const other = await createAgent(tenantId, { name: "No Key Agent", kind: "kyc" });
  await assert.rejects(
    () =>
      updateAgentRequestSignature(tenantId, other.agent.id, { required: true }),
    /public key is required/i,
  );
  const strictAgent = await updateAgentRequestSignature(tenantId, agent.id, {
    required: true,
  });
  assert.equal(strictAgent?.request_signature_required, true);
  const strictMissing = await authenticateAgentRequest(
    agentRequest(body, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": timestamp,
    }),
    body,
  );
  assert.equal(strictMissing.ok, false);
  if (!strictMissing.ok) assert.equal(strictMissing.code, "BAD_AGENT_SIGNATURE");
});

test("nonce is claimed only after auth and duplicate request IDs replay or conflict cleanly", async () => {
  const badKeyBody = await authorizeBody("req_nonce_badkey_001");
  const badAuth = await authorizeRoute(
    agentRequest(badKeyBody, {
      "x-agent-key": "ag_live_invalid-key",
      "x-agent-timestamp": String(Date.now()),
    }),
  );
  assert.equal(badAuth.status, 401);
  const badClaim = await claimNonce({
    tenantId,
    agentId: agent.id,
    requestId: "req_nonce_badkey_001",
  });
  assert.equal(badClaim.claimed, true);

  const manualBody = await authorizeBody("req_nonce_manual_001");
  const manualClaim = await claimNonce({
    tenantId,
    agentId: agent.id,
    requestId: "req_nonce_manual_001",
  });
  assert.equal(manualClaim.claimed, true);
  const conflictResponse = await authorizeRoute(
    agentRequest(manualBody, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": String(Date.now()),
    }),
  );
  assert.equal(conflictResponse.status, 409);
  const conflictBody = (await conflictResponse.json()) as {
    ok: boolean;
    error: { code: string };
  };
  assert.equal(conflictBody.ok, false);
  assert.equal(conflictBody.error.code, "REPLAY_DETECTED");
  assert.equal(
    await getAuthorizationByRequestId(tenantId, agent.id, "req_nonce_manual_001"),
    null,
  );

  const firstBody = await authorizeBody("req_route_replay_001");
  const firstResponse = await authorizeRoute(
    agentRequest(firstBody, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": String(Date.now()),
    }),
  );
  assert.equal(firstResponse.status, 200);
  const first = (await firstResponse.json()) as {
    decision: string;
    receipt_id: string;
    replayed: boolean;
  };
  assert.equal(first.decision, "ALLOW");
  assert.equal(first.replayed, false);

  const replayResponse = await authorizeRoute(
    agentRequest(firstBody, {
      "x-agent-key": apiKey,
      "x-agent-timestamp": String(Date.now()),
    }),
  );
  assert.equal(replayResponse.status, 200);
  const replay = (await replayResponse.json()) as {
    decision: string;
    receipt_id: string;
    replayed: boolean;
  };
  assert.equal(replay.decision, "ALLOW");
  assert.equal(replay.replayed, true);
  assert.equal(replay.receipt_id, first.receipt_id);

  const velocity = await getDailyVelocity(tenantId, agent.id);
  assert.equal(velocity.spent, 4_500);
  assert.equal(velocity.txCount, 1);
});

test("concurrent authorizations near daily cap never exceed the cap", async () => {
  const source = readFileSync(
    path.join(process.cwd(), "src", "lib", "runtime.ts"),
    "utf8",
  );
  assert.match(
    source,
    /SELECT spent, tx_count FROM daily_velocity[\s\S]*?FOR UPDATE/,
  );

  const tenant = await ensureTenant({ slug: "concurrent-cap", kind: "owner" });
  const created = await createAgent(tenant.id, {
    name: "Concurrency Agent",
    kind: "payouts",
  });
  await createMandate(tenant.id, {
    agent_id: created.agent.id,
    name: "Concurrency Mandate",
    allowed_actions: ["payout"],
    allowed_rails: [],
    per_txn_cap: 100_000,
    daily_cap: 100_000,
    monthly_cap: null,
    approval_threshold: 100_000,
    require_human_actions: [],
    risk_tier: "HIGH",
    status: "active",
  });

  const results = await Promise.allSettled([
    authorizeRequest({
      tenantId: tenant.id,
      agentId: created.agent.id,
      requestId: "req_concurrent_001",
      action: "payout",
      amount: 60_000,
    }),
    authorizeRequest({
      tenantId: tenant.id,
      agentId: created.agent.id,
      requestId: "req_concurrent_002",
      action: "payout",
      amount: 60_000,
    }),
  ]);
  const decisions = results.map((result) => {
    assert.equal(result.status, "fulfilled");
    return result.status === "fulfilled" ? result.value.decision : "ERROR";
  });
  assert.deepEqual([...decisions].sort(), ["ALLOW", "BLOCK"]);
  const velocity = await getDailyVelocity(tenant.id, created.agent.id);
  assert.ok(velocity.spent <= 100_000);
  assert.equal(velocity.spent, 60_000);
  assert.equal(velocity.txCount, 1);
  const audit = await verifyAuditChain(tenant.id);
  assert.equal(audit.ok, true);
});

test("expired approvals are lazily expired and cannot be approved", async () => {
  const paused = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_approval_expire_001",
    action: "issue_refund",
    amount: 5_000,
  });
  assert.equal(paused.decision, "PAUSE");
  assert.ok(paused.approvalId);

  const past = new Date(Date.now() - 60_000).toISOString();
  await query(
    `UPDATE approvals SET expires_at = $3::timestamptz WHERE tenant_id = $1 AND id = $2`,
    [tenantId, paused.approvalId!, past],
  );
  const pending = await listApprovals(tenantId, { status: "pending" });
  assert.ok(!pending.some((approval) => approval.id === paused.approvalId));
  const stored = await query<{ status: string }>(
    `SELECT status FROM approvals WHERE tenant_id = $1 AND id = $2`,
    [tenantId, paused.approvalId!],
  );
  assert.equal(stored.rows[0].status, "expired");
  const authRow = await getAuthorizationByRequestId(
    tenantId,
    agent.id,
    "req_approval_expire_001",
  );
  assert.equal(authRow?.decision, "BLOCK");

  const second = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_approval_expire_002",
    action: "issue_refund",
    amount: 5_000,
  });
  assert.ok(second.approvalId);
  await query(
    `UPDATE approvals SET expires_at = $3::timestamptz WHERE tenant_id = $1 AND id = $2`,
    [tenantId, second.approvalId!, past],
  );
  const decision = await decideApproval({
    tenantId,
    approvalId: second.approvalId!,
    decision: "approve",
    operator: "owner_test",
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.error, "expired");
    assert.equal(decision.approval?.status, "expired");
    assert.equal(decision.authorization?.decision, "BLOCK");
    assert.ok(decision.reasons?.some((reason) => reason.code === "APPROVAL_EXPIRED"));
  }
  const expiredEvents = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM audit_events
     WHERE tenant_id = $1 AND event_type = 'approval.expired'`,
    [tenantId],
  );
  assert.ok(expiredEvents.rows[0].count >= 2);
  assert.equal((await verifyAuditChain(tenantId)).ok, true);
});

test("approval re-check failure after kill switch activation denies and blocks", async () => {
  const paused = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_recheck_kill_001",
    action: "issue_refund",
    amount: 5_000,
  });
  assert.equal(paused.decision, "PAUSE");
  assert.ok(paused.approvalId);

  await query(
    `INSERT INTO kill_switches (id, tenant_id, scope, active, reason, updated_by, updated_at)
     VALUES ($1, $2, 'tenant', TRUE, $3, $4, NOW())`,
    ["ksw_test_001", tenantId, "Post-pause incident freeze", "owner_test"],
  );
  const decision = await decideApproval({
    tenantId,
    approvalId: paused.approvalId!,
    decision: "approve",
    operator: "owner_test",
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.error, "conflict");
    assert.equal(decision.approval?.status, "denied");
    assert.equal(decision.authorization?.decision, "BLOCK");
    assert.ok(
      decision.reasons?.some((reason) => reason.code === "KILL_SWITCH_ACTIVE"),
    );
  }
  const events = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM audit_events
     WHERE tenant_id = $1 AND event_type = 'approval.recheck_failed'`,
    [tenantId],
  );
  assert.equal(events.rows[0].count, 1);
  assert.equal((await verifyAuditChain(tenantId)).ok, true);
});

test("receipts reject flipped signatures, wrong amounts, wrong tenant, expiry and unknown IDs", async () => {
  const allowed = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_receipt_hardening_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(allowed.decision, "ALLOW");
  const receiptId = allowed.receipt!.receipt_id;

  const valid = await verifyReceipt({
    receipt_id: receiptId,
    action: "payout",
    amount: 4_500,
    tenant_id: tenantId,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.valid, true);

  const wrongAmount = await verifyReceipt({ receipt_id: receiptId, amount: 4_501 });
  assert.equal(wrongAmount.ok, false);
  assert.equal(wrongAmount.valid, false);
  assert.equal(wrongAmount.reason, "amount_mismatch");

  const wrongTenant = await verifyReceipt({
    receipt_id: receiptId,
    tenant_id: "other-tenant",
  });
  assert.equal(wrongTenant.ok, false);
  assert.equal(wrongTenant.valid, false);
  assert.equal(wrongTenant.reason, "tenant_mismatch");

  const unknown = await verifyReceipt({ receipt_id: "rcpt_unknown_001" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "not_found");

  const stored = await query<{ signature: unknown }>(
    `SELECT signature FROM receipts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, receiptId],
  );
  const signature =
    typeof stored.rows[0].signature === "string"
      ? JSON.parse(stored.rows[0].signature)
      : (stored.rows[0].signature as { alg: string; ed25519: string; mlDsa65: string });
  const bytes = base64Decode(signature.ed25519);
  bytes[0] ^= 0x01;
  await query(
    `UPDATE receipts SET signature = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
    [tenantId, receiptId, json({ ...signature, ed25519: base64Encode(bytes) })],
  );
  const flipped = await verifyReceipt({ receipt_id: receiptId });
  assert.equal(flipped.ok, false);
  assert.equal(flipped.valid, false);
  assert.equal(flipped.reason, "invalid_signature");

  const second = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_receipt_hardening_002",
    action: "payout",
    amount: 4_500,
  });
  const secondId = second.receipt!.receipt_id;
  await query(
    `UPDATE receipts SET expires_at = $3::timestamptz WHERE tenant_id = $1 AND id = $2`,
    [tenantId, secondId, new Date(Date.now() - 60_000).toISOString()],
  );
  const expired = await verifyReceipt({ receipt_id: secondId });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, "expired");
});

test("verify-receipt route supports x-gateway-key and scopes tenant auth", async () => {
  const allowed = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_verify_route_001",
    action: "payout",
    amount: 4_500,
  });
  const receiptId = allowed.receipt!.receipt_id;
  process.env.AGENTGUARD_GATEWAY_KEY = "gateway-key-sentinel-001";

  const wrongKey = await verifyReceiptRoute(
    new Request("http://localhost/api/v1/verify-receipt", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-key": "wrong" },
      body: JSON.stringify({ receipt_id: receiptId }),
    }),
  );
  assert.equal(wrongKey.status, 401);
  const wrongBody = (await wrongKey.json()) as { error: { code: string } };
  assert.equal(wrongBody.error.code, "INVALID_GATEWAY_KEY");

  const unknown = await verifyReceiptRoute(
    new Request("http://localhost/api/v1/verify-receipt", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-gateway-key": "gateway-key-sentinel-001",
      },
      body: JSON.stringify({ receipt_id: "rcpt_missing_001" }),
    }),
  );
  assert.equal(unknown.status, 404);

  const good = await verifyReceiptRoute(
    new Request("http://localhost/api/v1/verify-receipt", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-gateway-key": "gateway-key-sentinel-001",
      },
      body: JSON.stringify({
        receipt_id: receiptId,
        action: "payout",
        amount: 4_500,
        tenant_id: tenantId,
      }),
    }),
  );
  assert.equal(good.status, 200);
  const goodBody = (await good.json()) as { ok: boolean; valid: boolean };
  assert.equal(goodBody.ok, true);
  assert.equal(goodBody.valid, true);

  const wrongTenant = await verifyReceiptRoute(
    new Request("http://localhost/api/v1/verify-receipt", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-gateway-key": "gateway-key-sentinel-001",
      },
      body: JSON.stringify({ receipt_id: receiptId, tenant_id: "other-tenant" }),
    }),
  );
  assert.equal(wrongTenant.status, 200);
  const wrongTenantBody = (await wrongTenant.json()) as {
    ok: boolean;
    valid: boolean;
    reason: string;
  };
  assert.equal(wrongTenantBody.ok, true);
  assert.equal(wrongTenantBody.valid, false);
  assert.equal(wrongTenantBody.reason, "tenant_mismatch");

  const agentCrossTenant = await verifyReceiptRoute(
    new Request("http://localhost/api/v1/verify-receipt", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-agent-key": apiKey,
      },
      body: JSON.stringify({ receipt_id: receiptId, tenant_id: "other-tenant" }),
    }),
  );
  assert.equal(agentCrossTenant.status, 404);
});
