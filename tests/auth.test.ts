import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { ed25519 } from "@noble/curves/ed25519.js";
import { migrate, query, resetForTests } from "../src/lib/db.js";
import { base64Encode } from "../src/lib/crypto.js";
import { canonicalBytes } from "../src/lib/canonical.js";
import { ensureTenant } from "../src/lib/tenant.js";
import {
  createAgent,
  createMandate,
  updateAgentRequestSignature,
  type Agent,
} from "../src/lib/registry.js";
import {
  authenticateAgentKey,
  authenticateAgentRequest,
  verifyAgentTimestamp,
  verifyAgentRequestSignature,
} from "../src/lib/auth.js";
import { claimNonce, cleanupNonces } from "../src/lib/nonces.js";
import {
  authorizeRequest,
  getAuthorizationByRequestId,
  getDailyVelocity,
} from "../src/lib/runtime.js";

process.env.DDASHAGENT_TEST = "1";

let tenantId: string;
let agent: Agent;
let apiKey: string;

beforeEach(async () => {
  await resetForTests();
  await migrate();
  const tenant = await ensureTenant({
    slug: "auth-test-tenant",
    name: "Auth Test Tenant",
    kind: "owner",
  });
  tenantId = tenant.id;
  const created = await createAgent(tenant.id, {
    name: "Test Payouts Agent",
    kind: "payouts",
  });
  agent = created.agent;
  apiKey = created.apiKey;
});

afterEach(async () => {
  delete process.env.DDASHAGENT_REQUIRE_AGENT_SIGNATURES;
  await resetForTests();
});

test("valid agent key authenticates; wrong, expired, inactive keys fail clearly", async () => {
  const valid = await authenticateAgentKey(apiKey);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.agent.id, agent.id);
    assert.equal(valid.tenant.id, tenantId);
  }

  const wrong = await authenticateAgentKey("ag_live_not-a-real-key");
  assert.equal(wrong.ok, false);
  if (!wrong.ok) {
    assert.equal(wrong.status, 401);
    assert.equal(wrong.code, "INVALID_API_KEY");
  }

  await query(
    `UPDATE agents SET api_key_expires_at = $2::timestamptz WHERE id = $1`,
    [agent.id, new Date(Date.now() - 60_000).toISOString()],
  );
  const expired = await authenticateAgentKey(apiKey);
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.status, 401);
    assert.equal(expired.code, "API_KEY_EXPIRED");
  }

  await query(
    `UPDATE agents SET api_key_expires_at = $2::timestamptz, status = 'paused' WHERE id = $1`,
    [agent.id, new Date(Date.now() + 60_000).toISOString()],
  );
  const inactive = await authenticateAgentKey(apiKey);
  assert.equal(inactive.ok, false);
  if (!inactive.ok) {
    assert.equal(inactive.code, "AGENT_INACTIVE");
  }
});

test("timestamp window accepts fresh epoch-ms and ISO timestamps and rejects missing/stale", () => {
  const now = Date.now();
  assert.equal(
    verifyAgentTimestamp(String(now), now).ok,
    true,
  );
  assert.equal(
    verifyAgentTimestamp(new Date(now).toISOString(), now).ok,
    true,
  );

  const missing = verifyAgentTimestamp(null, now);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.status, 400);
    assert.equal(missing.code, "MISSING_TIMESTAMP");
  }

  const stale = verifyAgentTimestamp(String(now - 121_000), now);
  assert.equal(stale.ok, false);
  if (!stale.ok) {
    assert.equal(stale.status, 401);
    assert.equal(stale.code, "STALE_TIMESTAMP");
  }

  const garbage = verifyAgentTimestamp("not-a-timestamp", now);
  assert.equal(garbage.ok, false);
  if (!garbage.ok) {
    assert.equal(garbage.status, 401);
    assert.equal(garbage.code, "STALE_TIMESTAMP");
  }
});

test("request signature verification uses canonical body bytes and Ed25519", async () => {
  const keypair = ed25519.keygen();
  const publicKey = base64Encode(keypair.publicKey);
  const secretKey = keypair.secretKey;
  const body = {
    request_id: "req_sig_001",
    action: "payout",
    amount: 500,
  };
  const signature = base64Encode(ed25519.sign(canonicalBytes(body), secretKey));
  assert.equal(
    verifyAgentRequestSignature(publicKey, body, signature),
    true,
  );
  assert.equal(
    verifyAgentRequestSignature(publicKey, { ...body, amount: 501 }, signature),
    false,
  );
  assert.equal(verifyAgentRequestSignature(publicKey, body, null), false);

  const updated = await updateAgentRequestSignature(tenantId, agent.id, {
    required: true,
    publicKey,
  });
  assert.equal(updated?.request_signature_required, true);

  const timestamp = String(Date.now());
  const goodRequest = new Request("http://localhost/api/v1/authorize", {
    method: "POST",
    headers: {
      "x-agent-key": apiKey,
      "x-agent-timestamp": timestamp,
      "x-agent-signature": signature,
    },
  });
  const accepted = await authenticateAgentRequest(goodRequest, body);
  assert.equal(accepted.ok, true);

  const missingSignatureRequest = new Request(
    "http://localhost/api/v1/authorize",
    {
      method: "POST",
      headers: {
        "x-agent-key": apiKey,
        "x-agent-timestamp": timestamp,
      },
    },
  );
  const missing = await authenticateAgentRequest(
    missingSignatureRequest,
    body,
  );
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.status, 401);
    assert.equal(missing.code, "BAD_AGENT_SIGNATURE");
  }

  const missingTimestampRequest = new Request(
    "http://localhost/api/v1/authorize",
    {
      method: "POST",
      headers: {
        "x-agent-key": apiKey,
        "x-agent-signature": signature,
      },
    },
  );
  const noTimestamp = await authenticateAgentRequest(
    missingTimestampRequest,
    body,
  );
  assert.equal(noTimestamp.ok, false);
  if (!noTimestamp.ok) {
    assert.equal(noTimestamp.code, "MISSING_TIMESTAMP");
  }
});

test("nonce claim is single-use, expires cleanly, and replay returns existing authorization idempotently", async () => {
  await createMandate(tenantId, {
    agent_id: agent.id,
    name: "Replay Mandate",
    allowed_actions: ["payout"],
    allowed_rails: [],
    per_txn_cap: 50_000,
    daily_cap: 100_000,
    monthly_cap: null,
    approval_threshold: 10_000,
    require_human_actions: [],
    risk_tier: "HIGH",
    status: "active",
  });

  const firstNonce = await claimNonce({
    tenantId,
    agentId: agent.id,
    requestId: "req_replay_001",
  });
  assert.equal(firstNonce.claimed, true);

  const first = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_replay_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(first.decision, "ALLOW");
  assert.ok(first.receipt);
  assert.equal(first.replayed, false);

  const duplicate = await claimNonce({
    tenantId,
    agentId: agent.id,
    requestId: "req_replay_001",
  });
  assert.equal(duplicate.claimed, false);
  const existing = await getAuthorizationByRequestId(
    tenantId,
    agent.id,
    "req_replay_001",
  );
  assert.ok(existing);
  assert.equal(existing.id, first.authorizationId);

  const second = await authorizeRequest({
    tenantId,
    agentId: agent.id,
    requestId: "req_replay_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(second.decision, "ALLOW");
  assert.equal(second.replayed, true);
  assert.equal(second.authorizationId, first.authorizationId);
  assert.equal(second.receipt?.receipt_id, first.receipt?.receipt_id);

  const velocity = await getDailyVelocity(tenantId, agent.id);
  assert.equal(velocity.spent, 4_500);
  assert.equal(velocity.txCount, 1);

  const receiptCount = await query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM receipts WHERE tenant_id = $1 AND agent_id = $2`,
    [tenantId, agent.id],
  );
  assert.equal(receiptCount.rows[0].count, 1);

  const oldNonce = await claimNonce({
    tenantId,
    agentId: agent.id,
    requestId: "req_expired_nonce_001",
    now: new Date(Date.now() - 11 * 60 * 1000),
  });
  assert.equal(oldNonce.claimed, true);
  const reclaimed = await claimNonce({
    tenantId,
    agentId: agent.id,
    requestId: "req_expired_nonce_001",
  });
  assert.equal(reclaimed.claimed, true);

  const cleaned = await cleanupNonces(new Date(Date.now() + 60 * 60 * 1000));
  assert.ok(cleaned >= 1);
});
