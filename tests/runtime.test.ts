import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { json, migrate, query, resetForTests } from "../src/lib/db.js";
import { randomId, base64Encode, randomBytes } from "../src/lib/crypto.js";
import { verifyAuditChain } from "../src/lib/audit.js";
import {
  createAgent,
  createMandate,
  getAgentById,
  listAgents,
  listMandates,
  revokeMandate,
  rotateAgentKey,
  setAgentStatus,
  updateAgentRequestSignature,
  updateMandate,
  verifyMandateSignature,
} from "../src/lib/registry.js";
import {
  authorizeRequest,
  decideApproval,
  getDailyVelocity,
  listApprovals,
  verifyReceipt,
} from "../src/lib/runtime.js";
import { ensureSandboxTenant, ensureSeeded, type SeedSummary } from "../src/lib/seed.js";

process.env.DDASHAGENT_TEST = "1";

let seed: SeedSummary;

beforeEach(async () => {
  await resetForTests();
  await migrate();
  seed = await ensureSeeded();
});

afterEach(async () => {
  await resetForTests();
});

function agentOfKind(summary: SeedSummary, kind: string) {
  const agent = summary.agents.find((item) => item.kind === kind);
  assert.ok(agent, `missing seeded agent kind ${kind}`);
  return agent;
}

test("seed is idempotent and creates four agents, mandates, audit history and two pending approvals", async () => {
  assert.equal(seed.seeded, true);
  assert.equal(seed.tenant.slug, "owner");
  assert.equal(seed.tenant.name, "BFSI Workspace");
  assert.equal(seed.agents.length, 4);
  assert.equal(seed.mandates.length, 4);
  assert.equal(seed.pendingApprovals.length, 2);
  assert.ok(seed.auditEventCount >= 16);

  const kinds = seed.agents.map((agent) => agent.kind).sort();
  assert.deepEqual(kinds, [
    "collections",
    "kyc",
    "payouts",
    "underwriting",
  ]);

  const pendingActions = seed.pendingApprovals
    .map((approval) => `${approval.action}:${approval.amount}`)
    .sort();
  assert.deepEqual(pendingActions, [
    "credit_limit_change:75000",
    "issue_refund:18000",
  ]);

  const again = await ensureSeeded();
  assert.equal(again.seeded, false);
  assert.equal(again.tenant.id, seed.tenant.id);
  assert.equal(again.agents.length, 4);
  assert.equal(again.mandates.length, 4);
  assert.equal(again.pendingApprovals.length, 2);
  assert.equal(again.auditEventCount, seed.auditEventCount);

  const verification = await verifyAuditChain(seed.tenant.id);
  assert.equal(verification.ok, true);
  assert.equal(verification.entries, seed.auditEventCount);
  assert.ok(verification.checkpoints >= 3);
});

test("issue_refund 18000 pauses for approval and denying it blocks the authorization", async () => {
  const payouts = agentOfKind(seed, "payouts");
  const requested = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_pause_deny_001",
    action: "issue_refund",
    amount: 18_000,
    counterparty: "Customer A",
  });
  assert.equal(requested.decision, "PAUSE");
  assert.equal(requested.proceed, false);
  assert.equal(requested.receipt, null);
  assert.ok(requested.authorizationId);
  assert.ok(requested.approvalId);
  assert.ok(requested.expiresAt);
  assert.ok(
    requested.reasons.some(
      (reason) => reason.code === "HUMAN_APPROVAL_REQUIRED",
    ),
  );

  const pending = await listApprovals(seed.tenant.id, { status: "pending" });
  assert.equal(pending.length, 3);
  const created = pending.find((approval) => approval.id === requested.approvalId);
  assert.ok(created);
  assert.equal(created.status, "pending");
  assert.equal(created.amount, 18_000);

  const denied = await decideApproval({
    tenantId: seed.tenant.id,
    approvalId: requested.approvalId!,
    decision: "deny",
    operator: "owner_reviewer",
    reason: "Fraud check failed",
  });
  assert.equal(denied.ok, true);
  if (!denied.ok) throw new Error("expected deny to succeed");
  assert.equal(denied.approval.status, "denied");
  assert.equal(denied.authorization?.decision, "BLOCK");
  assert.ok(
    denied.authorization?.reasons.some(
      (reason) => reason.code === "APPROVAL_DENIED",
    ),
  );
  assert.equal(denied.receipt, null);

  const replay = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_pause_deny_001",
    action: "issue_refund",
    amount: 18_000,
  });
  assert.equal(replay.decision, "BLOCK");
  assert.equal(replay.replayed, true);
  assert.equal(replay.authorizationId, requested.authorizationId);

  const secondDecision = await decideApproval({
    tenantId: seed.tenant.id,
    approvalId: requested.approvalId!,
    decision: "approve",
    operator: "owner_reviewer",
  });
  assert.equal(secondDecision.ok, false);
  if (!secondDecision.ok) {
    assert.equal(secondDecision.error, "not_pending");
  }

  const verification = await verifyAuditChain(seed.tenant.id);
  assert.equal(verification.ok, true);
});

test("payout 4500 allows with a signed receipt and replay does not double spend", async () => {
  const payouts = agentOfKind(seed, "payouts");
  const result = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_allow_replay_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(result.decision, "ALLOW");
  assert.equal(result.proceed, true);
  assert.ok(result.receipt);
  assert.ok(result.receipt!.receipt_id.startsWith("rcpt_"));
  assert.equal(result.reasons[0].code, "POLICY_ALLOWED");

  const verified = await verifyReceipt({
    receipt_id: result.receipt!.receipt_id,
    action: "payout",
    amount: 4_500,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.valid, true);
  assert.equal(verified.tenant_id, seed.tenant.id);
  assert.equal(verified.amount, 4_500);

  const mismatch = await verifyReceipt({
    receipt_id: result.receipt!.receipt_id,
    action: "payout",
    amount: 4_501,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.reason, "amount_mismatch");

  const beforeVelocity = await getDailyVelocity(seed.tenant.id, payouts.id);
  assert.equal(beforeVelocity.spent, 4_500);
  assert.equal(beforeVelocity.txCount, 1);

  const replay = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_allow_replay_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(replay.decision, "ALLOW");
  assert.equal(replay.proceed, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.authorizationId, result.authorizationId);
  assert.equal(replay.receipt?.receipt_id, result.receipt!.receipt_id);

  const afterVelocity = await getDailyVelocity(seed.tenant.id, payouts.id);
  assert.equal(afterVelocity.spent, 4_500);
  assert.equal(afterVelocity.txCount, 1);

  const verification = await verifyAuditChain(seed.tenant.id);
  assert.equal(verification.ok, true);
});

test("approving a paused request re-checks policy, reserves velocity and issues a receipt", async () => {
  const underwriting = agentOfKind(seed, "underwriting");
  const paused = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: underwriting.id,
    requestId: "req_approve_flow_001",
    action: "credit_limit_change",
    amount: 75_000,
  });
  assert.equal(paused.decision, "PAUSE");
  assert.ok(paused.approvalId);

  const velocityBefore = await getDailyVelocity(
    seed.tenant.id,
    underwriting.id,
  );
  assert.equal(velocityBefore.spent, 0);

  const approved = await decideApproval({
    tenantId: seed.tenant.id,
    approvalId: paused.approvalId!,
    decision: "approve",
    operator: "owner_approver",
    reason: "Underwriting reviewed",
  });
  assert.equal(approved.ok, true);
  if (!approved.ok) throw new Error("expected approval to succeed");
  assert.equal(approved.approval.status, "approved");
  assert.equal(approved.approval.decided_by, "owner_approver");
  assert.equal(approved.authorization?.decision, "ALLOW");
  assert.equal(approved.authorization?.receipt_id, approved.receipt?.receipt_id);
  assert.ok(
    approved.authorization?.reasons.some(
      (reason) => reason.code === "HUMAN_APPROVED",
    ),
  );
  assert.ok(approved.receipt);

  const verified = await verifyReceipt({
    receipt_id: approved.receipt!.receipt_id,
    action: "credit_limit_change",
    amount: 75_000,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.valid, true);

  const velocityAfter = await getDailyVelocity(
    seed.tenant.id,
    underwriting.id,
  );
  assert.equal(velocityAfter.spent, 75_000);
  assert.equal(velocityAfter.txCount, 1);

  const replay = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: underwriting.id,
    requestId: "req_approve_flow_001",
    action: "credit_limit_change",
    amount: 75_000,
  });
  assert.equal(replay.decision, "ALLOW");
  assert.equal(replay.replayed, true);
  assert.equal(replay.receipt?.receipt_id, approved.receipt!.receipt_id);

  const velocityReplay = await getDailyVelocity(
    seed.tenant.id,
    underwriting.id,
  );
  assert.equal(velocityReplay.spent, 75_000);
  assert.equal(velocityReplay.txCount, 1);

  const verification = await verifyAuditChain(seed.tenant.id);
  assert.equal(verification.ok, true);
});

test("tampered and expired receipts fail verification", async () => {
  const payouts = agentOfKind(seed, "payouts");
  const first = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_receipt_tamper_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(first.decision, "ALLOW");
  const receiptId = first.receipt!.receipt_id;

  const row = await query<{ payload: unknown }>(
    `SELECT payload FROM receipts WHERE tenant_id = $1 AND id = $2`,
    [seed.tenant.id, receiptId],
  );
  const payload =
    typeof row.rows[0].payload === "string"
      ? JSON.parse(row.rows[0].payload)
      : (row.rows[0].payload as Record<string, unknown>);
  await query(
    `UPDATE receipts SET payload = $3::jsonb WHERE tenant_id = $1 AND id = $2`,
    [
      seed.tenant.id,
      receiptId,
      json({ ...payload, amount: 999_999 }),
    ],
  );
  const tampered = await verifyReceipt({ receipt_id: receiptId });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.valid, false);
  assert.equal(tampered.reason, "payload_mismatch");

  const second = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_receipt_expire_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(second.decision, "ALLOW");
  const secondId = second.receipt!.receipt_id;
  const past = new Date(Date.now() - 60_000).toISOString();
  await query(
    `UPDATE receipts SET expires_at = $3::timestamptz
     WHERE tenant_id = $1 AND id = $2`,
    [seed.tenant.id, secondId, past],
  );
  const expired = await verifyReceipt({ receipt_id: secondId });
  assert.equal(expired.ok, false);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, "expired");
});

test("kill switch blocks new requests and approval re-check conflicts", async () => {
  const underwriting = agentOfKind(seed, "underwriting");
  const payouts = agentOfKind(seed, "payouts");

  const paused = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: underwriting.id,
    requestId: "req_kill_switch_001",
    action: "credit_limit_change",
    amount: 75_000,
  });
  assert.equal(paused.decision, "PAUSE");
  assert.ok(paused.approvalId);

  await query(
    `INSERT INTO kill_switches (id, tenant_id, scope, active, reason, updated_by, updated_at)
     VALUES ($1, $2, 'tenant', TRUE, $3, $4, NOW())`,
    [randomId("ksw"), seed.tenant.id, "Incident response freeze", "owner_ops"],
  );

  const blocked = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: payouts.id,
    requestId: "req_kill_switch_002",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(blocked.decision, "BLOCK");
  assert.equal(blocked.proceed, false);
  assert.ok(
    blocked.reasons.some(
      (reason) =>
        reason.code === "KILL_SWITCH_ACTIVE" &&
        reason.message.includes("Incident response freeze"),
    ),
  );

  const decision = await decideApproval({
    tenantId: seed.tenant.id,
    approvalId: paused.approvalId!,
    decision: "approve",
    operator: "owner_approver",
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.error, "conflict");
    assert.ok(
      decision.reasons?.some((reason) => reason.code === "KILL_SWITCH_ACTIVE"),
    );
    assert.equal(decision.approval?.status, "denied");
    assert.equal(decision.authorization?.decision, "BLOCK");
  }

  const verification = await verifyAuditChain(seed.tenant.id);
  assert.equal(verification.ok, true);
});

test("daily cap blocks requests after spend reaches the mandate cap", async () => {
  const underwriting = agentOfKind(seed, "underwriting");
  for (let i = 1; i <= 8; i += 1) {
    const result = await authorizeRequest({
      tenantId: seed.tenant.id,
      agentId: underwriting.id,
      requestId: `req_daily_cap_${String(i).padStart(3, "0")}`,
      action: "credit_limit_change",
      amount: 50_000,
    });
    assert.equal(result.decision, "ALLOW", `request ${i} should be allowed`);
  }

  const velocity = await getDailyVelocity(seed.tenant.id, underwriting.id);
  assert.equal(velocity.spent, 400_000);

  const overCap = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: underwriting.id,
    requestId: "req_daily_cap_009",
    action: "credit_limit_change",
    amount: 1_000,
  });
  assert.equal(overCap.decision, "BLOCK");
  assert.equal(overCap.proceed, false);
  assert.ok(
    overCap.reasons.some((reason) => reason.code === "DAILY_CAP_EXCEEDED"),
  );

  const verification = await verifyAuditChain(seed.tenant.id);
  assert.equal(verification.ok, true);
});

test("sandbox tenants are isolated with independent data, velocity and audit chains", async () => {
  const ownerPayouts = agentOfKind(seed, "payouts");
  const sandbox = await ensureSandboxTenant("visitor-isolation-001");
  assert.equal(sandbox.seeded, true);
  assert.notEqual(sandbox.tenant.id, seed.tenant.id);
  assert.equal(sandbox.tenant.slug, "sandbox-visitor-isolation-001");
  assert.equal(sandbox.tenant.kind, "sandbox");
  assert.equal(sandbox.agents.length, 4);
  assert.equal(sandbox.pendingApprovals.length, 2);

  const sandboxPayouts = agentOfKind(sandbox, "payouts");
  assert.notEqual(sandboxPayouts.id, ownerPayouts.id);
  assert.equal(
    await getAgentById(seed.tenant.id, sandboxPayouts.id),
    null,
  );

  const ownerResult = await authorizeRequest({
    tenantId: seed.tenant.id,
    agentId: ownerPayouts.id,
    requestId: "req_isolation_same_001",
    action: "payout",
    amount: 4_500,
  });
  const sandboxResult = await authorizeRequest({
    tenantId: sandbox.tenant.id,
    agentId: sandboxPayouts.id,
    requestId: "req_isolation_same_001",
    action: "payout",
    amount: 4_500,
  });
  assert.equal(ownerResult.decision, "ALLOW");
  assert.equal(sandboxResult.decision, "ALLOW");
  assert.notEqual(ownerResult.authorizationId, sandboxResult.authorizationId);

  const ownerVelocity = await getDailyVelocity(
    seed.tenant.id,
    ownerPayouts.id,
  );
  const sandboxVelocity = await getDailyVelocity(
    sandbox.tenant.id,
    sandboxPayouts.id,
  );
  assert.equal(ownerVelocity.spent, 4_500);
  assert.equal(sandboxVelocity.spent, 4_500);
  assert.equal((await listAgents(seed.tenant.id)).length, 4);
  assert.equal((await listAgents(sandbox.tenant.id)).length, 4);

  const sandboxAgain = await ensureSandboxTenant("visitor-isolation-001");
  assert.equal(sandboxAgain.seeded, false);
  assert.equal(sandboxAgain.tenant.id, sandbox.tenant.id);
  assert.equal(sandboxAgain.agents.length, 4);

  const ownerAudit = await verifyAuditChain(seed.tenant.id);
  const sandboxAudit = await verifyAuditChain(sandbox.tenant.id);
  assert.equal(ownerAudit.ok, true);
  assert.equal(sandboxAudit.ok, true);
  assert.notEqual(ownerAudit.entries, 0);
  assert.notEqual(sandboxAudit.entries, 0);
});

test("registry manages API keys and hybrid-signed mandates", async () => {
  const created = await createAgent(seed.tenant.id, {
    name: "Treasury Reconciliation Agent",
    kind: "treasury",
    description: "Reconciles settlement files",
  });
  assert.ok(created.apiKey.startsWith("ag_live_"));
  assert.equal(
    Object.prototype.hasOwnProperty.call(created.agent, "api_key_hash"),
    false,
  );
  assert.ok(!JSON.stringify(created.agent).includes(created.apiKey));
  assert.equal(created.agent.api_key_last4, created.apiKey.slice(-4));

  const rotated = await rotateAgentKey(seed.tenant.id, created.agent.id, 30);
  assert.ok(rotated);
  assert.notEqual(rotated!.apiKey, created.apiKey);
  assert.equal(rotated!.agent.api_key_last4, rotated!.apiKey.slice(-4));

  const updatedSig = await updateAgentRequestSignature(
    seed.tenant.id,
    created.agent.id,
    { required: true, publicKey: base64Encode(randomBytes(32)) },
  );
  assert.equal(updatedSig?.request_signature_required, true);

  const paused = await setAgentStatus(
    seed.tenant.id,
    created.agent.id,
    "paused",
  );
  assert.equal(paused?.status, "paused");
  await setAgentStatus(seed.tenant.id, created.agent.id, "active");

  const mandate = await createMandate(seed.tenant.id, {
    agent_id: created.agent.id,
    name: "Treasury Mandate",
    allowed_actions: ["payout", "settle_account"],
    allowed_rails: ["neft"],
    per_txn_cap: 25_000,
    daily_cap: 100_000,
    monthly_cap: 500_000,
    approval_threshold: 10_000,
    require_human_actions: ["settle_account"],
    risk_tier: "MEDIUM",
    status: "active",
  });
  assert.equal(mandate.version, 1);
  assert.ok(mandate.signature);
  assert.ok(mandate.payload_hash);
  assert.equal(await verifyMandateSignature(mandate), true);

  const tampered = {
    ...mandate,
    allowed_actions: [...mandate.allowed_actions, "kyc_override"],
  };
  assert.equal(await verifyMandateSignature(tampered), false);

  const updated = await updateMandate(seed.tenant.id, mandate.id, {
    per_txn_cap: 30_000,
    name: "Treasury Mandate v2",
  });
  assert.ok(updated);
  assert.equal(updated!.version, 2);
  assert.equal(await verifyMandateSignature(updated!), true);
  assert.notEqual(updated!.signature?.ed25519, mandate.signature?.ed25519);

  const revoked = await revokeMandate(
    seed.tenant.id,
    mandate.id,
    "Agent offboarded",
  );
  assert.equal(revoked?.status, "revoked");
  assert.equal(revoked?.revoked_reason, "Agent offboarded");

  const seededMandates = await listMandates(seed.tenant.id, {
    status: "active",
  });
  assert.equal(seededMandates.length, 4);
  for (const item of seededMandates) {
    assert.equal(await verifyMandateSignature(item), true);
  }
});
