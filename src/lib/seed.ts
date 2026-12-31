import { getDb, migrate } from "./db.js";
import { randomId } from "./crypto.js";
import {
  ensureTenant,
  OWNER_TENANT_SLUG,
  type Tenant,
} from "./tenant.js";
import { appendAuditEvent, type AuditEventInput } from "./audit.js";
import {
  createAgent,
  createMandate,
  listAgents,
  listMandates,
  type Agent,
  type Mandate,
} from "./registry.js";
import {
  authorizeRequest,
  listApprovals,
  type Approval,
} from "./runtime.js";
import { DEMO_PRESETS, type DemoPreset } from "./demo.js";

export type SeedSummary = {
  seeded: boolean;
  tenant: Tenant;
  agents: Agent[];
  mandates: Mandate[];
  pendingApprovals: Approval[];
  auditEventCount: number;
};

type SeedAgentBlueprint = {
  name: string;
  kind: string;
  description: string;
};

const SEED_AGENTS: SeedAgentBlueprint[] = [
  {
    name: "Payouts Disbursal Agent",
    kind: "payouts",
    description:
      "Executes merchant payouts, customer refunds, and loan disbursals through payment rails.",
  },
  {
    name: "KYC Re-verification Agent",
    kind: "kyc",
    description:
      "Requests fresh KYC documents and verifies identity details for existing customers.",
  },
  {
    name: "Credit Underwriting Agent",
    kind: "underwriting",
    description:
      "Reviews credit bureau signals and proposes credit limit changes for underwriting.",
  },
  {
    name: "Collections Voice Agent",
    kind: "collections",
    description:
      "Runs borrower outreach over voice and messaging and records settlement or refund actions.",
  },
];

function agentByKind(agents: Agent[], kind: string): Agent {
  const agent = agents.find((item) => item.kind === kind);
  if (!agent) throw new Error(`Seed agent not found for kind ${kind}`);
  return agent;
}

function mandateForAgent(mandates: Mandate[], agentId: string): Mandate {
  const mandate = mandates.find((item) => item.agent_id === agentId);
  if (!mandate) throw new Error(`Seed mandate not found for agent ${agentId}`);
  return mandate;
}

function buildHistoricalEvents(
  agents: Agent[],
  mandates: Mandate[],
  now: Date,
): Array<{ hoursAgo: number; event: AuditEventInput }> {
  const payouts = agentByKind(agents, "payouts");
  const payoutsMandate = mandateForAgent(mandates, payouts.id);
  const kyc = agentByKind(agents, "kyc");
  const kycMandate = mandateForAgent(mandates, kyc.id);
  const underwriting = agentByKind(agents, "underwriting");
  const underwritingMandate = mandateForAgent(mandates, underwriting.id);
  const collections = agentByKind(agents, "collections");
  const collectionsMandate = mandateForAgent(mandates, collections.id);

  const specs: Array<{ hoursAgo: number; event: AuditEventInput }> = [
    {
      hoursAgo: 156,
      event: {
        actorType: "agent",
        actorId: payouts.id,
        eventType: "authorization.evaluated",
        action: "payout",
        amount: 4500,
        decision: "ALLOW",
        requestId: "hist_req_0001",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "payout INR 4500 evaluated: ALLOW",
        data: {
          reasons: [{ code: "POLICY_ALLOWED", message: "Within mandate" }],
          riskTier: "HIGH",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 155.5,
      event: {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "receipt.issued",
        action: "payout",
        amount: 4500,
        decision: "ALLOW",
        requestId: "hist_req_0001",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "Signed receipt issued for historical payout",
        data: { expiresInSeconds: 300 },
      },
    },
    {
      hoursAgo: 144,
      event: {
        actorType: "agent",
        actorId: payouts.id,
        eventType: "authorization.evaluated",
        action: "issue_refund",
        amount: 12000,
        decision: "PAUSE",
        requestId: "hist_req_0002",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "issue_refund INR 12000 evaluated: PAUSE",
        data: {
          reasons: [
            {
              code: "HUMAN_APPROVAL_REQUIRED",
              message: "Human approval required",
            },
          ],
          riskTier: "HIGH",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 143.8,
      event: {
        actorType: "agent",
        actorId: payouts.id,
        eventType: "approval.requested",
        action: "issue_refund",
        amount: 12000,
        decision: "PAUSE",
        requestId: "hist_req_0002",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "Approval requested for historical refund",
        data: { expiresInMinutes: 15 },
      },
    },
    {
      hoursAgo: 143.2,
      event: {
        actorType: "owner",
        actorId: "owner_seed",
        eventType: "approval.approved",
        action: "issue_refund",
        amount: 12000,
        decision: "ALLOW",
        requestId: "hist_req_0002",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "Historical refund approved by owner",
        data: { reason: "Customer dispute validated" },
      },
    },
    {
      hoursAgo: 143,
      event: {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "receipt.issued",
        action: "issue_refund",
        amount: 12000,
        decision: "ALLOW",
        requestId: "hist_req_0002",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "Signed receipt issued for approved refund",
        data: { expiresInSeconds: 300 },
      },
    },
    {
      hoursAgo: 132,
      event: {
        actorType: "agent",
        actorId: kyc.id,
        eventType: "authorization.blocked",
        action: "kyc_override",
        amount: 0,
        decision: "BLOCK",
        requestId: "hist_req_0003",
        agentId: kyc.id,
        mandateId: kycMandate.id,
        summary: "Blocked kyc_override: ACTION_NOT_ALLOWED",
        data: {
          reasons: [
            {
              code: "ACTION_NOT_ALLOWED",
              message: "Action kyc_override is not allowed by the mandate",
            },
          ],
          riskTier: "MEDIUM",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 120,
      event: {
        actorType: "agent",
        actorId: underwriting.id,
        eventType: "authorization.evaluated",
        action: "credit_limit_change",
        amount: 20000,
        decision: "ALLOW",
        requestId: "hist_req_0004",
        agentId: underwriting.id,
        mandateId: underwritingMandate.id,
        summary: "credit_limit_change INR 20000 evaluated: ALLOW",
        data: {
          reasons: [{ code: "POLICY_ALLOWED", message: "Within mandate" }],
          riskTier: "HIGH",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 119.5,
      event: {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "receipt.issued",
        action: "credit_limit_change",
        amount: 20000,
        decision: "ALLOW",
        requestId: "hist_req_0004",
        agentId: underwriting.id,
        mandateId: underwritingMandate.id,
        summary: "Signed receipt issued for credit limit change",
        data: { expiresInSeconds: 300 },
      },
    },
    {
      hoursAgo: 108,
      event: {
        actorType: "agent",
        actorId: underwriting.id,
        eventType: "authorization.evaluated",
        action: "credit_limit_change",
        amount: 75000,
        decision: "PAUSE",
        requestId: "hist_req_0005",
        agentId: underwriting.id,
        mandateId: underwritingMandate.id,
        summary: "credit_limit_change INR 75000 evaluated: PAUSE",
        data: {
          reasons: [
            {
              code: "HUMAN_APPROVAL_REQUIRED",
              message: "Human approval required",
            },
          ],
          riskTier: "HIGH",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 107.8,
      event: {
        actorType: "agent",
        actorId: underwriting.id,
        eventType: "approval.requested",
        action: "credit_limit_change",
        amount: 75000,
        decision: "PAUSE",
        requestId: "hist_req_0005",
        agentId: underwriting.id,
        mandateId: underwritingMandate.id,
        summary: "Approval requested for historical credit limit change",
        data: { expiresInMinutes: 15 },
      },
    },
    {
      hoursAgo: 96,
      event: {
        actorType: "agent",
        actorId: collections.id,
        eventType: "authorization.evaluated",
        action: "send_collections_message",
        amount: 0,
        decision: "ALLOW",
        requestId: "hist_req_0006",
        agentId: collections.id,
        mandateId: collectionsMandate.id,
        summary: "send_collections_message evaluated: ALLOW",
        data: {
          reasons: [{ code: "POLICY_ALLOWED", message: "Within mandate" }],
          riskTier: "MEDIUM",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 95.5,
      event: {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "receipt.issued",
        action: "send_collections_message",
        amount: 0,
        decision: "ALLOW",
        requestId: "hist_req_0006",
        agentId: collections.id,
        mandateId: collectionsMandate.id,
        summary: "Signed receipt issued for collections message",
        data: { expiresInSeconds: 300 },
      },
    },
    {
      hoursAgo: 72,
      event: {
        actorType: "agent",
        actorId: collections.id,
        eventType: "authorization.evaluated",
        action: "issue_refund",
        amount: 18000,
        decision: "PAUSE",
        requestId: "hist_req_0007",
        agentId: collections.id,
        mandateId: collectionsMandate.id,
        summary: "issue_refund INR 18000 evaluated: PAUSE",
        data: {
          reasons: [
            {
              code: "HUMAN_APPROVAL_REQUIRED",
              message: "Human approval required",
            },
          ],
          riskTier: "MEDIUM",
          policyVersion: 1,
        },
      },
    },
    {
      hoursAgo: 71.5,
      event: {
        actorType: "agent",
        actorId: collections.id,
        eventType: "approval.requested",
        action: "issue_refund",
        amount: 18000,
        decision: "PAUSE",
        requestId: "hist_req_0007",
        agentId: collections.id,
        mandateId: collectionsMandate.id,
        summary: "Approval requested for collections refund",
        data: { expiresInMinutes: 15 },
      },
    },
    {
      hoursAgo: 48,
      event: {
        actorType: "agent",
        actorId: payouts.id,
        eventType: "authorization.blocked",
        action: "payout",
        amount: 60000,
        decision: "BLOCK",
        requestId: "hist_req_0008",
        agentId: payouts.id,
        mandateId: payoutsMandate.id,
        summary: "Blocked payout: PER_TXN_CAP_EXCEEDED",
        data: {
          reasons: [
            {
              code: "PER_TXN_CAP_EXCEEDED",
              message: "Amount 60000 exceeds per-transaction cap 50000",
            },
          ],
          riskTier: "HIGH",
          policyVersion: 1,
        },
      },
    },
  ];

  return specs.map((spec) => ({
    hoursAgo: spec.hoursAgo,
    event: {
      ...spec.event,
      ts: new Date(now.getTime() - spec.hoursAgo * 60 * 60 * 1000),
    },
  }));
}

async function seedTenantDataset(tenant: Tenant): Promise<void> {
  const agents: Agent[] = [];
  for (const blueprint of SEED_AGENTS) {
    const created = await createAgent(tenant.id, blueprint);
    agents.push(created.agent);
  }

  const payouts = agentByKind(agents, "payouts");
  const kyc = agentByKind(agents, "kyc");
  const underwriting = agentByKind(agents, "underwriting");
  const collections = agentByKind(agents, "collections");

  const mandates: Mandate[] = [];
  mandates.push(
    await createMandate(tenant.id, {
      agent_id: payouts.id,
      name: "Payouts Disbursal Mandate",
      allowed_actions: ["payout", "issue_refund", "disburse_loan"],
      allowed_rails: [],
      per_txn_cap: 50_000,
      daily_cap: 200_000,
      monthly_cap: 1_500_000,
      approval_threshold: 10_000,
      require_human_actions: ["issue_refund", "disburse_loan"],
      risk_tier: "HIGH",
      status: "active",
    }),
  );
  mandates.push(
    await createMandate(tenant.id, {
      agent_id: kyc.id,
      name: "KYC Re-verification Mandate",
      allowed_actions: [
        "request_document",
        "verify_identity",
        "update_customer_profile",
      ],
      allowed_rails: [],
      per_txn_cap: 0,
      daily_cap: 0,
      monthly_cap: null,
      approval_threshold: 0,
      require_human_actions: ["update_customer_profile"],
      risk_tier: "MEDIUM",
      status: "active",
    }),
  );
  mandates.push(
    await createMandate(tenant.id, {
      agent_id: underwriting.id,
      name: "Credit Underwriting Mandate",
      allowed_actions: [
        "credit_limit_change",
        "credit_limit_increase",
        "disburse_loan",
      ],
      allowed_rails: [],
      per_txn_cap: 100_000,
      daily_cap: 400_000,
      monthly_cap: 2_000_000,
      approval_threshold: 50_000,
      require_human_actions: [],
      risk_tier: "HIGH",
      status: "active",
    }),
  );
  mandates.push(
    await createMandate(tenant.id, {
      agent_id: collections.id,
      name: "Collections Voice Mandate",
      allowed_actions: [
        "send_collections_message",
        "settle_account",
        "payment_reminder",
        "issue_refund",
      ],
      allowed_rails: [],
      per_txn_cap: 25_000,
      daily_cap: 100_000,
      monthly_cap: 500_000,
      approval_threshold: 15_000,
      require_human_actions: ["issue_refund"],
      risk_tier: "MEDIUM",
      status: "active",
    }),
  );

  const now = new Date();
  const historical = buildHistoricalEvents(agents, mandates, now);
  const db = await getDb();
  await db.transaction(async (t) => {
    for (const item of historical) {
      await appendAuditEvent(t, tenant.id, item.event);
    }
  });

  const refundResult = await authorizeRequest({
    tenantId: tenant.id,
    agentId: payouts.id,
    requestId: "seed_pending_refund_18000",
    action: "issue_refund",
    amount: 18_000,
    currency: "INR",
    counterparty: "Retail customer refund",
    description:
      "Customer refund awaiting owner approval before disbursal.",
    operator: { actorType: "agent", actorId: payouts.id },
  });
  if (refundResult.decision !== "PAUSE") {
    throw new Error(
      `Seed expected PAUSE for pending refund, got ${refundResult.decision}`,
    );
  }

  const creditResult = await authorizeRequest({
    tenantId: tenant.id,
    agentId: underwriting.id,
    requestId: "seed_pending_credit_75000",
    action: "credit_limit_change",
    amount: 75_000,
    currency: "INR",
    counterparty: "Customer credit line",
    description:
      "Credit limit increase awaiting owner approval after underwriting review.",
    operator: { actorType: "agent", actorId: underwriting.id },
  });
  if (creditResult.decision !== "PAUSE") {
    throw new Error(
      `Seed expected PAUSE for pending credit limit change, got ${creditResult.decision}`,
    );
  }
}

async function buildSummary(
  tenant: Tenant,
  seeded: boolean,
): Promise<SeedSummary> {
  const agents = await listAgents(tenant.id);
  const mandates = await listMandates(tenant.id);
  const pendingApprovals = await listApprovals(tenant.id, {
    status: "pending",
  });
  const db = await getDb();
  const countRow = await db.one<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count FROM audit_events WHERE tenant_id = $1`,
    [tenant.id],
  );
  return {
    seeded,
    tenant,
    agents,
    mandates,
    pendingApprovals,
    auditEventCount: Number(countRow?.count ?? 0),
  };
}

const seedLocks = new Map<string, Promise<SeedSummary>>();

function withSeedLock(
  key: string,
  fn: () => Promise<SeedSummary>,
): Promise<SeedSummary> {
  const existing = seedLocks.get(key);
  if (existing) return existing;
  const promise = (async () => {
    try {
      return await fn();
    } finally {
      seedLocks.delete(key);
    }
  })();
  seedLocks.set(key, promise);
  return promise;
}

export async function ensureSeeded(): Promise<SeedSummary> {
  return withSeedLock(`owner:${OWNER_TENANT_SLUG}`, async () => {
    await migrate();
    const tenant = await ensureTenant({
      slug: OWNER_TENANT_SLUG,
      name: "BFSI Workspace",
      kind: "owner",
    });
    const existing = await listAgents(tenant.id);
    if (existing.length > 0) {
      return buildSummary(tenant, false);
    }
    await seedTenantDataset(tenant);
    return buildSummary(tenant, true);
  });
}

export async function ensureSandboxTenant(
  sandboxId: string,
): Promise<SeedSummary> {
  const normalized = sandboxId.trim();
  if (!normalized || normalized.length > 80) {
    throw new Error("A valid sandboxId is required");
  }
  const slug = `sandbox-${normalized}`;
  return withSeedLock(`sandbox:${slug}`, async () => {
    await migrate();
    const tenant = await ensureTenant({
      slug,
      name: `BFSI Sandbox ${normalized.slice(0, 8)}`,
      kind: "sandbox",
    });
    const existing = await listAgents(tenant.id);
    if (existing.length > 0) {
      return buildSummary(tenant, false);
    }
    await seedTenantDataset(tenant);
    return buildSummary(tenant, true);
  });
}

export function getSeedDemo(): DemoPreset[] {
  return DEMO_PRESETS.map((preset) => ({ ...preset }));
}

export function seedRequestId(prefix = "req"): string {
  return randomId(prefix);
}
