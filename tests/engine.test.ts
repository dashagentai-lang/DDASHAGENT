import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTION_CATALOG,
  evaluateAuthorization,
  isActionSensitive,
  type KillSwitchState,
  type PolicyAgent,
  type PolicyContext,
  type PolicyMandate,
} from "../src/lib/engine.js";

const NOW = new Date("2026-12-31T10:00:00.000Z");

const activeAgent: PolicyAgent = {
  id: "agt_payouts",
  status: "active",
  name: "Payouts Disbursal Agent",
  kind: "payouts",
};

function makeMandate(overrides: Partial<PolicyMandate> = {}): PolicyMandate {
  return {
    id: "mnd_1",
    tenant_id: "ten_1",
    agent_id: activeAgent.id,
    name: "Payouts Mandate",
    status: "active",
    allowed_actions: ["payout", "issue_refund", "disburse_loan"],
    allowed_rails: [],
    per_txn_cap: 50_000,
    daily_cap: 200_000,
    monthly_cap: 1_500_000,
    approval_threshold: 10_000,
    require_human_actions: ["issue_refund", "disburse_loan"],
    risk_tier: "HIGH",
    valid_from: "2026-01-01T00:00:00.000Z",
    valid_until: "2027-01-01T00:00:00.000Z",
    version: 1,
    ...overrides,
  };
}

function makeContext(overrides: Partial<PolicyContext> = {}): PolicyContext {
  return {
    now: NOW,
    todaySpent: 0,
    todayCount: 0,
    monthSpent: 0,
    approval: null,
    ...overrides,
  };
}

function killSwitches(
  overrides: Partial<KillSwitchState> = {},
): KillSwitchState {
  return { tenantActive: false, agentActive: false, reasons: [], ...overrides };
}

function codes(result: { reasons: { code: string }[] }): string[] {
  return result.reasons.map((reason) => reason.code);
}

test("engine allows a request within caps", () => {
  const result = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 4500 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(result.decision, "ALLOW");
  assert.deepEqual(codes(result), ["POLICY_ALLOWED"]);
  assert.equal(result.riskTier, "HIGH");
  assert.equal(result.policyVersion, 1);
  assert.equal(result.requiresApproval, false);
});

test("kill switch blocks tenant or agent scoped and includes reason", () => {
  const request = { agentId: activeAgent.id, action: "payout", amount: 4500 };
  const tenantBlocked = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate(),
    killSwitches: killSwitches({
      tenantActive: true,
      reasons: ["Incident response freeze"],
    }),
    context: makeContext(),
  });
  assert.equal(tenantBlocked.decision, "BLOCK");
  assert.ok(codes(tenantBlocked).includes("KILL_SWITCH_ACTIVE"));
  assert.match(tenantBlocked.reasons[0].message, /Incident response freeze/);

  const agentBlocked = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate(),
    killSwitches: killSwitches({
      agentActive: true,
      reasons: ["Anomalous payout pattern"],
    }),
    context: makeContext(),
  });
  assert.equal(agentBlocked.decision, "BLOCK");
  assert.ok(codes(agentBlocked).includes("KILL_SWITCH_ACTIVE"));
});

test("inactive or missing agent blocks with AGENT_INACTIVE", () => {
  const request = { agentId: activeAgent.id, action: "payout", amount: 100 };
  const paused = evaluateAuthorization(request, {
    agent: { ...activeAgent, status: "paused" },
    mandate: makeMandate(),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.equal(paused.decision, "BLOCK");
  assert.ok(codes(paused).includes("AGENT_INACTIVE"));

  const missing = evaluateAuthorization(request, {
    agent: null,
    mandate: makeMandate(),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.equal(missing.decision, "BLOCK");
  assert.ok(codes(missing).includes("AGENT_INACTIVE"));
});

test("mandate presence, status, validity window and agent binding are enforced", () => {
  const request = { agentId: activeAgent.id, action: "payout", amount: 100 };

  const noMandate = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: null,
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.ok(codes(noMandate).includes("NO_MANDATE"));

  const revoked = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate({ status: "revoked" }),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.ok(codes(revoked).includes("MANDATE_INACTIVE"));

  const expiredStatus = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate({ status: "expired" }),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.ok(codes(expiredStatus).includes("MANDATE_EXPIRED"));

  const expiredDate = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate({ valid_until: "2026-12-30T00:00:00.000Z" }),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.ok(codes(expiredDate).includes("MANDATE_EXPIRED"));

  const future = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate({ valid_from: "2027-01-02T00:00:00.000Z" }),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.ok(codes(future).includes("MANDATE_NOT_YET_VALID"));

  const mismatch = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate({ agent_id: "agt_other" }),
    killSwitches: killSwitches(),
    context: makeContext(),
  });
  assert.ok(codes(mismatch).includes("MANDATE_AGENT_MISMATCH"));
});

test("action and rail restrictions block requests", () => {
  const actionBlocked = evaluateAuthorization(
    { agentId: activeAgent.id, action: "kyc_override", amount: 0 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.ok(codes(actionBlocked).includes("ACTION_NOT_ALLOWED"));

  const railMandate = makeMandate({ allowed_rails: ["neft", "rtgs"] });
  const railBlocked = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 100, rail: "card" },
    {
      agent: activeAgent,
      mandate: railMandate,
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.ok(codes(railBlocked).includes("RAIL_NOT_ALLOWED"));

  const railAllowed = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 100, rail: "neft" },
    {
      agent: activeAgent,
      mandate: railMandate,
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(railAllowed.decision, "ALLOW");

  const railIgnoredWhenUnrestricted = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 100, rail: "card" },
    {
      agent: activeAgent,
      mandate: makeMandate({ allowed_rails: [] }),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(railIgnoredWhenUnrestricted.decision, "ALLOW");
});

test("amount validation and per-transaction, daily and monthly caps block", () => {
  const negative = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: -1 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.ok(codes(negative).includes("INVALID_AMOUNT"));

  const perTxn = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 50_001 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.ok(codes(perTxn).includes("PER_TXN_CAP_EXCEEDED"));

  const daily = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 5000 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext({ todaySpent: 198_000 }),
    },
  );
  assert.equal(daily.decision, "BLOCK");
  assert.ok(codes(daily).includes("DAILY_CAP_EXCEEDED"));
  const dailyReason = daily.reasons.find(
    (reason) => reason.code === "DAILY_CAP_EXCEEDED",
  );
  assert.match(dailyReason?.message ?? "", /2000/);

  const monthly = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 5000 },
    {
      agent: activeAgent,
      mandate: makeMandate({ monthly_cap: 10_000 }),
      killSwitches: killSwitches(),
      context: makeContext({ monthSpent: 8000 }),
    },
  );
  assert.ok(codes(monthly).includes("MONTHLY_CAP_EXCEEDED"));

  const noMonthlyCap = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 40_000 },
    {
      agent: activeAgent,
      mandate: makeMandate({
        monthly_cap: null,
        approval_threshold: null,
        require_human_actions: [],
      }),
      killSwitches: killSwitches(),
      context: makeContext({ monthSpent: 10_000_000 }),
    },
  );
  assert.equal(noMonthlyCap.decision, "ALLOW");
});

test("human approval threshold and require_human_actions pause", () => {
  const overThreshold = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 10_001 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(overThreshold.decision, "PAUSE");
  assert.deepEqual(codes(overThreshold), ["HUMAN_APPROVAL_REQUIRED"]);
  assert.equal(overThreshold.requiresApproval, true);

  const atThreshold = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 10_000 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(atThreshold.decision, "ALLOW");

  const humanAction = evaluateAuthorization(
    { agentId: activeAgent.id, action: "issue_refund", amount: 0 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(humanAction.decision, "PAUSE");

  const zeroThresholdPositive = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 1 },
    {
      agent: activeAgent,
      mandate: makeMandate({
        approval_threshold: 0,
        require_human_actions: [],
      }),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(zeroThresholdPositive.decision, "PAUSE");

  const disabledThreshold = evaluateAuthorization(
    { agentId: activeAgent.id, action: "payout", amount: 49_000 },
    {
      agent: activeAgent,
      mandate: makeMandate({
        approval_threshold: null,
        require_human_actions: [],
      }),
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(disabledThreshold.decision, "ALLOW");
});

test("valid matching approval allows and invalid approvals do not", () => {
  const mandate = makeMandate();
  const request = {
    agentId: activeAgent.id,
    action: "issue_refund",
    amount: 18_000,
  };
  const valid = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate,
    killSwitches: killSwitches(),
    context: makeContext({
      approval: {
        id: "apr_1",
        status: "approved",
        action: "issue_refund",
        amount: 18_000,
        expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
      },
    }),
  });
  assert.equal(valid.decision, "ALLOW");
  assert.deepEqual(codes(valid), ["HUMAN_APPROVED"]);
  assert.equal(valid.requiresApproval, false);

  const wrongAmount = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate,
    killSwitches: killSwitches(),
    context: makeContext({
      approval: {
        id: "apr_2",
        status: "approved",
        action: "issue_refund",
        amount: 17_999,
        expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
      },
    }),
  });
  assert.equal(wrongAmount.decision, "PAUSE");

  const wrongAction = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate,
    killSwitches: killSwitches(),
    context: makeContext({
      approval: {
        id: "apr_3",
        status: "approved",
        action: "payout",
        amount: 18_000,
        expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
      },
    }),
  });
  assert.equal(wrongAction.decision, "PAUSE");

  const expired = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate,
    killSwitches: killSwitches(),
    context: makeContext({
      approval: {
        id: "apr_4",
        status: "approved",
        action: "issue_refund",
        amount: 18_000,
        expiresAt: new Date(NOW.getTime() - 1000).toISOString(),
      },
    }),
  });
  assert.equal(expired.decision, "PAUSE");

  const pending = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate,
    killSwitches: killSwitches(),
    context: makeContext({
      approval: {
        id: "apr_5",
        status: "pending",
        action: "issue_refund",
        amount: 18_000,
        expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
      },
    }),
  });
  assert.equal(pending.decision, "PAUSE");
});

test("approval never overrides kill switch, revoked mandate, restrictions or caps", () => {
  const approval = {
    id: "apr_override",
    status: "approved",
    action: "issue_refund",
    amount: 18_000,
    expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
  };
  const request = {
    agentId: activeAgent.id,
    action: "issue_refund",
    amount: 18_000,
  };

  const kill = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate(),
    killSwitches: killSwitches({ tenantActive: true, reasons: ["freeze"] }),
    context: makeContext({ approval }),
  });
  assert.equal(kill.decision, "BLOCK");
  assert.ok(codes(kill).includes("KILL_SWITCH_ACTIVE"));
  assert.ok(!codes(kill).includes("HUMAN_APPROVED"));

  const revoked = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate({ status: "revoked" }),
    killSwitches: killSwitches(),
    context: makeContext({ approval }),
  });
  assert.equal(revoked.decision, "BLOCK");
  assert.ok(codes(revoked).includes("MANDATE_INACTIVE"));

  const notAllowed = evaluateAuthorization(
    { ...request, action: "kyc_override", amount: 18_000 },
    {
      agent: activeAgent,
      mandate: makeMandate(),
      killSwitches: killSwitches(),
      context: makeContext({
        approval: { ...approval, action: "kyc_override" },
      }),
    },
  );
  assert.equal(notAllowed.decision, "BLOCK");
  assert.ok(codes(notAllowed).includes("ACTION_NOT_ALLOWED"));

  const capped = evaluateAuthorization(request, {
    agent: activeAgent,
    mandate: makeMandate(),
    killSwitches: killSwitches(),
    context: makeContext({
      approval,
      todaySpent: 190_000,
    }),
  });
  assert.equal(capped.decision, "BLOCK");
  assert.ok(codes(capped).includes("DAILY_CAP_EXCEEDED"));
  assert.ok(!codes(capped).includes("HUMAN_APPROVED"));
});

test("multiple block reasons are collected deterministically", () => {
  const result = evaluateAuthorization(
    { agentId: activeAgent.id, action: "kyc_override", amount: 60_000, rail: "card" },
    {
      agent: { ...activeAgent, status: "revoked" },
      mandate: makeMandate({
        allowed_rails: ["neft"],
        per_txn_cap: 50_000,
        daily_cap: 10_000,
        monthly_cap: 20_000,
      }),
      killSwitches: killSwitches(),
      context: makeContext({ todaySpent: 5000, monthSpent: 15_000 }),
    },
  );
  assert.equal(result.decision, "BLOCK");
  const blockCodes = codes(result);
  for (const expected of [
    "AGENT_INACTIVE",
    "ACTION_NOT_ALLOWED",
    "RAIL_NOT_ALLOWED",
    "PER_TXN_CAP_EXCEEDED",
    "DAILY_CAP_EXCEEDED",
    "MONTHLY_CAP_EXCEEDED",
  ]) {
    assert.ok(blockCodes.includes(expected), `missing ${expected}`);
  }
  assert.equal(blockCodes[0], "AGENT_INACTIVE");
});

test("zero amount actions respect caps and approval rules", () => {
  const kycMandate = makeMandate({
    allowed_actions: ["request_document", "update_customer_profile"],
    per_txn_cap: 0,
    daily_cap: 0,
    monthly_cap: null,
    approval_threshold: 0,
    require_human_actions: ["update_customer_profile"],
    risk_tier: "MEDIUM",
    version: 3,
  });
  const allowedZero = evaluateAuthorization(
    { agentId: activeAgent.id, action: "request_document", amount: 0 },
    {
      agent: activeAgent,
      mandate: kycMandate,
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(allowedZero.decision, "ALLOW");
  assert.equal(allowedZero.riskTier, "MEDIUM");
  assert.equal(allowedZero.policyVersion, 3);

  const humanZero = evaluateAuthorization(
    { agentId: activeAgent.id, action: "update_customer_profile", amount: 0 },
    {
      agent: activeAgent,
      mandate: kycMandate,
      killSwitches: killSwitches(),
      context: makeContext(),
    },
  );
  assert.equal(humanZero.decision, "PAUSE");
});

test("action catalog and sensitivity metadata cover key BFSI actions", () => {
  assert.ok(ACTION_CATALOG.length >= 13);
  for (const action of [
    "issue_refund",
    "payout",
    "disburse_loan",
    "kyc_override",
    "change_credit_limit",
    "credit_limit_change",
    "credit_limit_increase",
    "update_bank_account",
    "send_collections_message",
    "close_account",
    "write_off",
    "settle_account",
    "verify_identity",
    "request_document",
  ]) {
    const entry = ACTION_CATALOG.find((item) => item.action === action);
    assert.ok(entry, `missing catalog entry ${action}`);
    assert.ok(entry.label.length > 0);
    assert.ok(entry.description.length > 0);
    assert.ok(["LOW", "MEDIUM", "HIGH"].includes(entry.risk));
  }
  assert.equal(isActionSensitive("issue_refund"), true);
  assert.equal(isActionSensitive("kyc_override"), true);
  assert.equal(isActionSensitive("send_collections_message"), true);
  assert.equal(isActionSensitive("request_document"), false);
});
