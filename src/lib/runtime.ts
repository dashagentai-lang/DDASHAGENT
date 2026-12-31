import { getDb, json, parseJson, tx, type DbExecutor } from "./db.js";
import { randomId } from "./crypto.js";
import { canonicalize, sha256Hex } from "./canonical.js";
import {
  signHybrid,
  verifyHybrid,
  type HybridSignature,
} from "./crypto.js";
import {
  getTenantKeyMaterial,
  getTenantPublicKeys,
  publicKeyFingerprint,
} from "./tenant.js";
import {
  evaluateAuthorization,
  type Decision,
  type KillSwitchState,
  type PolicyAgent,
  type PolicyMandate,
  type Reason,
  type RiskTier,
} from "./engine.js";
import { appendAuditEvent, type AuditActorType } from "./audit.js";

export const RECEIPT_TTL_SECONDS = 300;
export const APPROVAL_TTL_SECONDS = 15 * 60;

export type AuthorizeOperator = {
  actorType: "owner" | "agent" | "operator";
  actorId?: string;
};

export type AuthorizeInput = {
  tenantId: string;
  agentId?: string;
  requestId: string;
  action: string;
  amount: number;
  currency?: string;
  rail?: string;
  counterparty?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  operator?: AuthorizeOperator;
  skipReplayCheck?: boolean;
  now?: Date | string | number;
};

export type ApprovalStatus =
  | "pending"
  | "approved"
  | "denied"
  | "expired"
  | "cancelled";

export type Authorization = {
  id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  request_id: string;
  action: string;
  amount: number;
  currency: string;
  rail: string | null;
  counterparty: string | null;
  metadata: Record<string, unknown> | null;
  decision: Decision;
  reasons: Reason[];
  evaluated_policy_version: number;
  receipt_id: string | null;
  created_at: string;
};

export type Approval = {
  id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  authorization_id: string | null;
  request_id: string;
  action: string;
  amount: number;
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  requested_at: string;
  expires_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
  decision_reason: string | null;
  approval_token_hash: string | null;
};

export type Receipt = {
  id: string;
  receipt_id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  authorization_id: string | null;
  request_id: string;
  action: string;
  amount: number;
  currency: string;
  issued_at: string;
  expires_at: string;
  payload: Record<string, unknown>;
  signature: HybridSignature;
  public_key_fingerprint: string;
  verified_at: string | null;
};

export type AuthorizeResult = {
  decision: Decision;
  proceed: boolean;
  authorizationId: string | null;
  reasons: Reason[];
  receipt: Receipt | null;
  approval: Approval | null;
  approvalId?: string | null;
  expiresAt?: string | null;
  replayed?: boolean;
  riskTier?: RiskTier;
  policyVersion?: number;
  agentId?: string;
};

export type ApprovalOperator =
  | string
  | {
      actorType?: "owner" | "operator" | "agent";
      actorId?: string;
      id?: string;
    };

export type DecideApprovalInput = {
  tenantId: string;
  approvalId: string;
  decision: "approve" | "deny";
  operator?: ApprovalOperator;
  reason?: string;
  now?: Date | string | number;
};

export type DecideApprovalResult =
  | {
      ok: true;
      approval: Approval;
      authorization: Authorization | null;
      receipt: Receipt | null;
    }
  | {
      ok: false;
      error: string;
      reasons?: Reason[];
      approval?: Approval | null;
      authorization?: Authorization | null;
      status?: string;
    };

export type VerifyReceiptInput = {
  receipt_id?: string;
  receipt?:
    | string
    | { id?: string; receipt_id?: string; signature?: unknown };
  action?: string;
  amount?: number;
  tenant_id?: string;
};

export type VerifyReceiptResult = {
  ok: boolean;
  valid: boolean;
  receipt_id?: string;
  reason?: string;
  action?: string;
  amount?: number;
  currency?: string;
  expires_at?: string;
  issued_at?: string;
  tenant_id?: string;
};

export class VelocityExceeded extends Error {
  readonly code = "DAILY_CAP_EXCEEDED";
  readonly spent: number;
  readonly amount: number;
  readonly dailyCap: number;
  readonly remaining: number;

  constructor(spent: number, amount: number, dailyCap: number) {
    super(
      `Daily velocity cap ${dailyCap} exceeded: spent ${spent} + amount ${amount}`,
    );
    this.name = "VelocityExceeded";
    this.spent = spent;
    this.amount = amount;
    this.dailyCap = dailyCap;
    this.remaining = Math.max(0, dailyCap - spent);
  }
}

type AgentRow = {
  id: string;
  tenant_id: string;
  name: string;
  kind: string;
  status: string;
};

type MandateRow = {
  id: string;
  tenant_id: string;
  agent_id: string;
  name: string;
  status: string;
  allowed_actions: unknown;
  allowed_rails: unknown;
  per_txn_cap: number | string;
  daily_cap: number | string;
  monthly_cap: number | string | null;
  approval_threshold: number | string;
  require_human_actions: unknown;
  risk_tier: RiskTier;
  valid_from: Date | string | null;
  valid_until: Date | string | null;
  version: number | string;
};

type AuthorizationRow = {
  id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  request_id: string;
  action: string;
  amount: number | string;
  currency: string;
  rail: string | null;
  counterparty: string | null;
  metadata: unknown;
  decision: Decision;
  reasons: unknown;
  evaluated_policy_version: number | string;
  receipt_id: string | null;
  created_at: Date | string;
};

type ApprovalRow = {
  id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  authorization_id: string | null;
  request_id: string;
  action: string;
  amount: number | string;
  payload: unknown;
  status: ApprovalStatus;
  requested_at: Date | string;
  expires_at: Date | string | null;
  decided_at: Date | string | null;
  decided_by: string | null;
  decision_reason: string | null;
  approval_token_hash: string | null;
};

type ReceiptRow = {
  id: string;
  tenant_id: string;
  agent_id: string;
  mandate_id: string | null;
  authorization_id: string | null;
  request_id: string;
  action: string;
  amount: number | string;
  currency: string;
  issued_at: Date | string;
  expires_at: Date | string;
  payload: unknown;
  signature: unknown;
  public_key_fingerprint: string;
  verified_at: Date | string | null;
};

function iso(value: Date | string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function isoRequired(value: Date | string): string {
  return iso(value) ?? new Date(0).toISOString();
}

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === "string");
      }
    } catch {
      return [];
    }
  }
  return [];
}

function parseReasons(value: unknown): Reason[] {
  if (Array.isArray(value)) {
    return value
      .filter(
        (item): item is { code: string; message: string } =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof (item as { code?: unknown }).code === "string",
      )
      .map((item) => ({
        code: item.code,
        message:
          typeof (item as { message?: unknown }).message === "string"
            ? (item as { message: string }).message
            : item.code,
      }));
  }
  if (typeof value === "string") {
    try {
      return parseReasons(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

function parseRecord(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function parseSignature(value: unknown): HybridSignature {
  const parsed = parseJson<HybridSignature>(value);
  return parsed;
}

function mapAuthorization(row: AuthorizationRow): Authorization {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    agent_id: row.agent_id,
    mandate_id: row.mandate_id,
    request_id: row.request_id,
    action: row.action,
    amount: Number(row.amount),
    currency: row.currency,
    rail: row.rail,
    counterparty: row.counterparty,
    metadata:
      row.metadata === null || row.metadata === undefined
        ? null
        : parseRecord(row.metadata),
    decision: row.decision,
    reasons: parseReasons(row.reasons),
    evaluated_policy_version: Number(row.evaluated_policy_version),
    receipt_id: row.receipt_id,
    created_at: isoRequired(row.created_at),
  };
}

function mapApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    agent_id: row.agent_id,
    mandate_id: row.mandate_id,
    authorization_id: row.authorization_id,
    request_id: row.request_id,
    action: row.action,
    amount: Number(row.amount),
    payload: parseRecord(row.payload),
    status: row.status,
    requested_at: isoRequired(row.requested_at),
    expires_at: iso(row.expires_at),
    decided_at: iso(row.decided_at),
    decided_by: row.decided_by,
    decision_reason: row.decision_reason,
    approval_token_hash: row.approval_token_hash,
  };
}

function mapReceipt(row: ReceiptRow): Receipt {
  return {
    id: row.id,
    receipt_id: row.id,
    tenant_id: row.tenant_id,
    agent_id: row.agent_id,
    mandate_id: row.mandate_id,
    authorization_id: row.authorization_id,
    request_id: row.request_id,
    action: row.action,
    amount: Number(row.amount),
    currency: row.currency,
    issued_at: isoRequired(row.issued_at),
    expires_at: isoRequired(row.expires_at),
    payload: parseRecord(row.payload),
    signature: parseSignature(row.signature),
    public_key_fingerprint: row.public_key_fingerprint,
    verified_at: iso(row.verified_at),
  };
}

function resolveNow(value?: Date | string | number): Date {
  if (value === undefined) return new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`Invalid timestamp: ${String(value)}`);
  }
  return date;
}

function dayString(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function monthBounds(now: Date): { start: string; end: string } {
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
  );
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0),
  );
  return { start: start.toISOString(), end: end.toISOString() };
}

function resolveOperator(operator?: ApprovalOperator | AuthorizeOperator): {
  actorType: "owner" | "operator" | "agent";
  actorId: string | null;
} {
  if (!operator) return { actorType: "owner", actorId: null };
  if (typeof operator === "string") {
    return { actorType: "owner", actorId: operator };
  }
  const actorType =
    operator.actorType === "agent" || operator.actorType === "operator"
      ? operator.actorType
      : "owner";
  const rawId = "actorId" in operator ? operator.actorId : undefined;
  const fallbackId = "id" in operator ? operator.id : undefined;
  return { actorType, actorId: rawId ?? fallbackId ?? null };
}

export async function reserveDailyVelocity(
  txExecutor: DbExecutor,
  tenantId: string,
  agentId: string,
  amount: number,
  now: Date | string | number = new Date(),
  dailyCap?: number | null,
): Promise<{ day: string; spent: number; txCount: number }> {
  const date = resolveNow(now);
  const day = dayString(date);
  const nowIso = date.toISOString();

  await txExecutor.query(
    `INSERT INTO daily_velocity (tenant_id, agent_id, day, spent, tx_count, updated_at)
     VALUES ($1, $2, $3::date, 0, 0, $4::timestamptz)
     ON CONFLICT (tenant_id, agent_id, day) DO NOTHING`,
    [tenantId, agentId, day, nowIso],
  );

  const current = await txExecutor.one<{
    spent: number | string;
    tx_count: number | string;
  }>(
    `SELECT spent, tx_count FROM daily_velocity
     WHERE tenant_id = $1 AND agent_id = $2 AND day = $3::date
     FOR UPDATE`,
    [tenantId, agentId, day],
  );
  const spent = Number(current?.spent ?? 0);
  if (
    dailyCap !== undefined &&
    dailyCap !== null &&
    Number.isFinite(dailyCap) &&
    spent + amount > dailyCap
  ) {
    throw new VelocityExceeded(spent, amount, dailyCap);
  }

  const updated = await txExecutor.one<{
    spent: number | string;
    tx_count: number | string;
  }>(
    `UPDATE daily_velocity
     SET spent = spent + $4, tx_count = tx_count + 1, updated_at = $5::timestamptz
     WHERE tenant_id = $1 AND agent_id = $2 AND day = $3::date
     RETURNING spent, tx_count`,
    [tenantId, agentId, day, amount, nowIso],
  );
  return {
    day,
    spent: Number(updated?.spent ?? spent + amount),
    txCount: Number(updated?.tx_count ?? (Number(current?.tx_count ?? 0) + 1)),
  };
}

export async function getDailyVelocity(
  tenantId: string,
  agentId: string,
  now: Date | string | number = new Date(),
  executor?: DbExecutor,
): Promise<{ day: string; spent: number; txCount: number }> {
  const date = resolveNow(now);
  const day = dayString(date);
  const db = executor ?? (await getDb());
  const row = await db.one<{
    spent: number | string;
    tx_count: number | string;
  }>(
    `SELECT spent, tx_count FROM daily_velocity
     WHERE tenant_id = $1 AND agent_id = $2 AND day = $3::date`,
    [tenantId, agentId, day],
  );
  return {
    day,
    spent: Number(row?.spent ?? 0),
    txCount: Number(row?.tx_count ?? 0),
  };
}

export async function monthSpent(
  tenantId: string,
  agentId: string,
  now: Date | string | number = new Date(),
  executor?: DbExecutor,
): Promise<number> {
  const date = resolveNow(now);
  const bounds = monthBounds(date);
  const db = executor ?? (await getDb());
  const row = await db.one<{ total: number | string | null }>(
    `SELECT COALESCE(SUM(amount), 0) AS total
     FROM authorizations
     WHERE tenant_id = $1 AND agent_id = $2
       AND decision = 'ALLOW'
       AND created_at >= $3::timestamptz
       AND created_at < $4::timestamptz`,
    [tenantId, agentId, bounds.start, bounds.end],
  );
  return Number(row?.total ?? 0);
}

export const getMonthSpent = monthSpent;

function mapMandate(row: MandateRow): PolicyMandate {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    agent_id: row.agent_id,
    name: row.name,
    status: row.status,
    allowed_actions: parseStringArray(row.allowed_actions),
    allowed_rails: parseStringArray(row.allowed_rails),
    per_txn_cap: Number(row.per_txn_cap),
    daily_cap: Number(row.daily_cap),
    monthly_cap:
      row.monthly_cap === null || row.monthly_cap === undefined
        ? null
        : Number(row.monthly_cap),
    approval_threshold: Number(row.approval_threshold),
    require_human_actions: parseStringArray(row.require_human_actions),
    risk_tier: row.risk_tier,
    valid_from: iso(row.valid_from),
    valid_until: iso(row.valid_until),
    version: Number(row.version),
  };
}

async function loadMandate(
  txExecutor: DbExecutor,
  tenantId: string,
  agentId: string,
  now: Date,
): Promise<PolicyMandate | null> {
  const result = await txExecutor.query<MandateRow>(
    `SELECT * FROM mandates
     WHERE tenant_id = $1 AND agent_id = $2
     ORDER BY version DESC, created_at DESC`,
    [tenantId, agentId],
  );
  if (result.rows.length === 0) return null;
  const mandates = result.rows.map(mapMandate);
  const nowMs = now.getTime();
  const activeValid = mandates.find((mandate) => {
    if (mandate.status !== "active") return false;
    const from = mandate.valid_from ? Date.parse(String(mandate.valid_from)) : null;
    const until = mandate.valid_until
      ? Date.parse(String(mandate.valid_until))
      : null;
    if (from !== null && !Number.isNaN(from) && from > nowMs) return false;
    if (until !== null && !Number.isNaN(until) && until <= nowMs) return false;
    return true;
  });
  return activeValid ?? mandates[0];
}

async function loadKillSwitches(
  txExecutor: DbExecutor,
  tenantId: string,
  agentId: string,
): Promise<KillSwitchState> {
  const result = await txExecutor.query<{
    scope: string;
    active: boolean;
    reason: string | null;
  }>(
    `SELECT scope, active, reason FROM kill_switches
     WHERE tenant_id = $1 AND active = TRUE
       AND (scope = 'tenant' OR (scope = 'agent' AND agent_id = $2))`,
    [tenantId, agentId],
  );
  let tenantActive = false;
  let agentActive = false;
  const reasons: string[] = [];
  for (const row of result.rows) {
    if (row.scope === "tenant") tenantActive = true;
    if (row.scope === "agent") agentActive = true;
    const reason = row.reason?.trim();
    reasons.push(reason || `${row.scope} kill switch active`);
  }
  return { tenantActive, agentActive, reasons };
}

export type IssueReceiptParams = {
  tenantId: string;
  agentId: string;
  mandateId?: string | null;
  authorizationId?: string | null;
  requestId: string;
  action: string;
  amount: number;
  currency?: string;
  now?: Date | string | number;
  ttlSeconds?: number;
};

export async function issueReceipt(
  txExecutor: DbExecutor,
  params: IssueReceiptParams,
): Promise<Receipt> {
  const now = resolveNow(params.now);
  const ttlSeconds = params.ttlSeconds ?? RECEIPT_TTL_SECONDS;
  const issuedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
  const currency = params.currency ?? "INR";
  const receiptId = randomId("rcpt");

  const payload = {
    receipt_id: receiptId,
    tenant_id: params.tenantId,
    authorization_id: params.authorizationId ?? null,
    request_id: params.requestId,
    agent_id: params.agentId,
    mandate_id: params.mandateId ?? null,
    action: params.action,
    amount: Number(params.amount),
    currency,
    issued_at: issuedAt,
    expires_at: expiresAt,
  };

  const material = await getTenantKeyMaterial(params.tenantId, txExecutor);
  const signature = signHybrid(payload, material.privateKeys);
  const fingerprint = publicKeyFingerprint(material.publicKeys);

  const row = await txExecutor.one<ReceiptRow>(
    `INSERT INTO receipts (
       id, tenant_id, agent_id, mandate_id, authorization_id, request_id,
       action, amount, currency, issued_at, expires_at, payload, signature,
       public_key_fingerprint, verified_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10::timestamptz, $11::timestamptz, $12::jsonb, $13::jsonb,
       $14, NULL
     ) RETURNING *`,
    [
      receiptId,
      params.tenantId,
      params.agentId,
      params.mandateId ?? null,
      params.authorizationId ?? null,
      params.requestId,
      params.action,
      Number(params.amount),
      currency,
      issuedAt,
      expiresAt,
      json(payload),
      json(signature),
      fingerprint,
    ],
  );
  if (!row) throw new Error("Failed to issue receipt");
  return mapReceipt(row);
}

async function authorizeInTransaction(
  t: DbExecutor,
  input: AuthorizeInput,
): Promise<AuthorizeResult> {
  const now = resolveNow(input.now);
  const nowIso = now.toISOString();
  const tenantId = input.tenantId;
  const currency = input.currency ?? "INR";

  if (!input.agentId) {
    const reasons: Reason[] = [
      { code: "AGENT_INACTIVE", message: "agentId is required to authorize" },
    ];
    await appendAuditEvent(t, tenantId, {
      actorType: "system",
      actorId: "ddashagent",
      eventType: "authorization.blocked",
      action: input.action,
      amount: input.amount,
      decision: "BLOCK",
      requestId: input.requestId,
      summary: `Blocked ${input.action}: missing agentId`,
      data: { reasons },
    });
    return {
      decision: "BLOCK",
      proceed: false,
      authorizationId: null,
      reasons,
      receipt: null,
      approval: null,
    };
  }

  const agentRow = await t.one<AgentRow>(
    `SELECT id, tenant_id, name, kind, status FROM agents
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, input.agentId],
  );
  if (!agentRow) {
    const reasons: Reason[] = [
      { code: "AGENT_INACTIVE", message: "Agent was not found in this tenant" },
    ];
    await appendAuditEvent(t, tenantId, {
      actorType: "system",
      actorId: "ddashagent",
      eventType: "authorization.blocked",
      action: input.action,
      amount: input.amount,
      decision: "BLOCK",
      requestId: input.requestId,
      agentId: input.agentId,
      summary: `Blocked ${input.action}: agent not found`,
      data: { reasons },
    });
    return {
      decision: "BLOCK",
      proceed: false,
      authorizationId: null,
      reasons,
      receipt: null,
      approval: null,
    };
  }

  const agent: PolicyAgent = {
    id: agentRow.id,
    status: agentRow.status,
    name: agentRow.name,
    kind: agentRow.kind,
  };

  const existingRow = await t.one<AuthorizationRow>(
    `SELECT * FROM authorizations
     WHERE tenant_id = $1 AND agent_id = $2 AND request_id = $3`,
    [tenantId, agent.id, input.requestId],
  );

  if (existingRow) {
    const existing = mapAuthorization(existingRow);
    if (existing.decision === "ALLOW") {
      let receipt: Receipt | null = null;
      if (existing.receipt_id) {
        const receiptRow = await t.one<ReceiptRow>(
          `SELECT * FROM receipts WHERE tenant_id = $1 AND id = $2`,
          [tenantId, existing.receipt_id],
        );
        receipt = receiptRow ? mapReceipt(receiptRow) : null;
      }
      return {
        decision: "ALLOW",
        proceed: true,
        authorizationId: existing.id,
        reasons: existing.reasons,
        receipt,
        approval: null,
        replayed: true,
        riskTier: undefined,
        policyVersion: existing.evaluated_policy_version,
        agentId: agent.id,
      };
    }

    if (existing.decision === "BLOCK") {
      return {
        decision: "BLOCK",
        proceed: false,
        authorizationId: existing.id,
        reasons: existing.reasons,
        receipt: null,
        approval: null,
        replayed: true,
        policyVersion: existing.evaluated_policy_version,
        agentId: agent.id,
      };
    }

    const approvalRow = await t.one<ApprovalRow>(
      `SELECT * FROM approvals
       WHERE tenant_id = $1 AND (authorization_id = $2 OR (agent_id = $3 AND request_id = $4))
       ORDER BY requested_at DESC
       LIMIT 1`,
      [tenantId, existing.id, existing.agent_id, existing.request_id],
    );
    const approval = approvalRow ? mapApproval(approvalRow) : null;

    if (approval && approval.status === "approved" && existing.receipt_id) {
      const receiptRow = await t.one<ReceiptRow>(
        `SELECT * FROM receipts WHERE tenant_id = $1 AND id = $2`,
        [tenantId, existing.receipt_id],
      );
      return {
        decision: "ALLOW",
        proceed: true,
        authorizationId: existing.id,
        reasons: existing.reasons,
        receipt: receiptRow ? mapReceipt(receiptRow) : null,
        approval: null,
        replayed: true,
        policyVersion: existing.evaluated_policy_version,
        agentId: existing.agent_id,
      };
    }

    if (approval && approval.status === "pending") {
      const expiresMs = approval.expires_at
        ? Date.parse(approval.expires_at)
        : null;
      if (expiresMs !== null && expiresMs <= now.getTime()) {
        const updatedApprovalRow = await t.one<ApprovalRow>(
          `UPDATE approvals SET status = 'expired', decided_at = $3::timestamptz,
             decision_reason = COALESCE(decision_reason, 'expired')
           WHERE tenant_id = $1 AND id = $2
           RETURNING *`,
          [tenantId, approval.id, nowIso],
        );
        const expiredReasons: Reason[] = [
          ...existing.reasons,
          {
            code: "APPROVAL_EXPIRED",
            message: "Approval request expired before a decision",
          },
        ];
        const updatedAuthRow = await t.one<AuthorizationRow>(
          `UPDATE authorizations SET decision = 'BLOCK', reasons = $3::jsonb
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, existing.id, json(expiredReasons)],
        );
        await appendAuditEvent(t, tenantId, {
          actorType: "system",
          actorId: "ddashagent",
          eventType: "approval.expired",
          action: approval.action,
          amount: approval.amount,
          decision: "BLOCK",
          requestId: approval.request_id,
          agentId: approval.agent_id,
          mandateId: approval.mandate_id,
          summary: `Approval ${approval.id} expired on replay check`,
          data: {
            approvalId: approval.id,
            authorizationId: existing.id,
            reasons: expiredReasons,
          },
        });
        const updatedApproval = updatedApprovalRow
          ? mapApproval(updatedApprovalRow)
          : { ...approval, status: "expired" as const };
        const updatedAuth = updatedAuthRow
          ? mapAuthorization(updatedAuthRow)
          : {
              ...existing,
              decision: "BLOCK" as const,
              reasons: expiredReasons,
            };
        return {
          decision: "BLOCK",
          proceed: false,
          authorizationId: updatedAuth.id,
          reasons: expiredReasons,
          receipt: null,
          approval: null,
          replayed: true,
          policyVersion: updatedAuth.evaluated_policy_version,
          agentId: agent.id,
        };
      }
      return {
        decision: "PAUSE",
        proceed: false,
        authorizationId: existing.id,
        reasons: existing.reasons,
        receipt: null,
        approval: null,
        approvalId: approval.id,
        expiresAt: approval.expires_at,
        replayed: true,
        policyVersion: existing.evaluated_policy_version,
        agentId: agent.id,
      };
    }

    if (
      approval &&
      (approval.status === "denied" || approval.status === "expired")
    ) {
      return {
        decision: "BLOCK",
        proceed: false,
        authorizationId: existing.id,
        reasons: existing.reasons,
        receipt: null,
        approval: null,
        replayed: true,
        policyVersion: existing.evaluated_policy_version,
        agentId: agent.id,
      };
    }

    return {
      decision: "PAUSE",
      proceed: false,
      authorizationId: existing.id,
      reasons: existing.reasons,
      receipt: null,
      approval: null,
      approvalId: approval?.id ?? null,
      expiresAt: approval?.expires_at ?? null,
      replayed: true,
      policyVersion: existing.evaluated_policy_version,
      agentId: agent.id,
    };
  }

  const mandate = await loadMandate(t, tenantId, agent.id, now);
  const killSwitches = await loadKillSwitches(t, tenantId, agent.id);
  const velocity = await getDailyVelocity(tenantId, agent.id, now, t);
  const spentThisMonth = await monthSpent(tenantId, agent.id, now, t);

  const approvedRow = await t.one<ApprovalRow>(
    `SELECT * FROM approvals
     WHERE tenant_id = $1 AND agent_id = $2 AND request_id = $3
       AND action = $4 AND amount = $5
       AND status = 'approved'
       AND (expires_at IS NULL OR expires_at > $6::timestamptz)
     ORDER BY decided_at DESC
     LIMIT 1`,
    [
      tenantId,
      agent.id,
      input.requestId,
      input.action,
      input.amount,
      nowIso,
    ],
  );
  const approvedContext = approvedRow
    ? {
        id: approvedRow.id,
        status: approvedRow.status,
        action: approvedRow.action,
        amount: Number(approvedRow.amount),
        expiresAt: iso(approvedRow.expires_at),
      }
    : null;

  const policyResult = evaluateAuthorization(
    {
      agentId: agent.id,
      action: input.action,
      amount: input.amount,
      rail: input.rail,
      currency,
      requestId: input.requestId,
    },
    {
      agent,
      mandate,
      killSwitches,
      context: {
        now,
        todaySpent: velocity.spent,
        todayCount: velocity.txCount,
        monthSpent: spentThisMonth,
        approval: approvedContext,
      },
    },
  );

  const authorizationId = randomId("auth");
  const authRow = await t.one<AuthorizationRow>(
    `INSERT INTO authorizations (
       id, tenant_id, agent_id, mandate_id, request_id, action, amount,
       currency, rail, counterparty, metadata, decision, reasons,
       evaluated_policy_version, receipt_id, created_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11::jsonb, $12, $13::jsonb,
       $14, NULL, $15::timestamptz
     ) RETURNING *`,
    [
      authorizationId,
      tenantId,
      agent.id,
      mandate?.id ?? null,
      input.requestId,
      input.action,
      input.amount,
      currency,
      input.rail ?? null,
      input.counterparty ?? null,
      input.metadata ? json(input.metadata) : null,
      policyResult.decision,
      json(policyResult.reasons),
      policyResult.policyVersion,
      nowIso,
    ],
  );
  if (!authRow) throw new Error("Failed to write authorization");
  const authorization = mapAuthorization(authRow);

  const actorType: AuditActorType = input.operator?.actorType ?? "agent";
  const actorId = input.operator?.actorId ?? agent.id;

  await appendAuditEvent(t, tenantId, {
    actorType,
    actorId,
    eventType: "authorization.evaluated",
    action: input.action,
    amount: input.amount,
    decision: policyResult.decision,
    requestId: input.requestId,
    agentId: agent.id,
    mandateId: mandate?.id ?? null,
    summary: `${input.action} ${currency} ${input.amount} evaluated: ${policyResult.decision}`,
    data: {
      authorizationId,
      riskTier: policyResult.riskTier,
      policyVersion: policyResult.policyVersion,
      requiresApproval: policyResult.requiresApproval,
      reasons: policyResult.reasons,
      currency,
      rail: input.rail ?? null,
      counterparty: input.counterparty ?? null,
      description: input.description ?? null,
      metadata: input.metadata ?? null,
    },
  });

  if (policyResult.decision === "ALLOW") {
    try {
      await reserveDailyVelocity(
        t,
        tenantId,
        agent.id,
        input.amount,
        now,
        mandate?.daily_cap,
      );
    } catch (error) {
      if (error instanceof VelocityExceeded) {
        const blockedReasons: Reason[] = [
          ...policyResult.reasons.filter(
            (reason) => reason.code !== "POLICY_ALLOWED",
          ),
          {
            code: "DAILY_CAP_EXCEEDED",
            message: error.message,
          },
        ];
        const blockedRow = await t.one<AuthorizationRow>(
          `UPDATE authorizations SET decision = 'BLOCK', reasons = $3::jsonb
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, authorizationId, json(blockedReasons)],
        );
        const blocked = blockedRow
          ? mapAuthorization(blockedRow)
          : {
              ...authorization,
              decision: "BLOCK" as const,
              reasons: blockedReasons,
            };
        await appendAuditEvent(t, tenantId, {
          actorType,
          actorId,
          eventType: "authorization.blocked",
          action: input.action,
          amount: input.amount,
          decision: "BLOCK",
          requestId: input.requestId,
          agentId: agent.id,
          mandateId: mandate?.id ?? null,
          summary: `Blocked ${input.action}: DAILY_CAP_EXCEEDED (velocity reservation)`,
          data: {
            authorizationId,
            reasons: blockedReasons,
            riskTier: policyResult.riskTier,
            policyVersion: policyResult.policyVersion,
          },
        });
        return {
          decision: "BLOCK",
          proceed: false,
          authorizationId: blocked.id,
          reasons: blockedReasons,
          receipt: null,
          approval: null,
          replayed: false,
          riskTier: policyResult.riskTier,
          policyVersion: policyResult.policyVersion,
          agentId: agent.id,
        };
      }
      throw error;
    }

    const receipt = await issueReceipt(t, {
      tenantId,
      agentId: agent.id,
      mandateId: mandate?.id ?? null,
      authorizationId,
      requestId: input.requestId,
      action: input.action,
      amount: input.amount,
      currency,
      now,
    });

    await t.query(
      `UPDATE authorizations SET receipt_id = $3 WHERE tenant_id = $1 AND id = $2`,
      [tenantId, authorizationId, receipt.id],
    );

    await appendAuditEvent(t, tenantId, {
      actorType: "system",
      actorId: "ddashagent",
      eventType: "receipt.issued",
      action: input.action,
      amount: input.amount,
      decision: "ALLOW",
      requestId: input.requestId,
      agentId: agent.id,
      mandateId: mandate?.id ?? null,
      summary: `Signed receipt ${receipt.id} issued for ${input.action}`,
      data: {
        receiptId: receipt.id,
        authorizationId,
        expiresAt: receipt.expires_at,
      },
    });

    return {
      decision: "ALLOW",
      proceed: true,
      authorizationId,
      reasons: policyResult.reasons,
      receipt,
      approval: null,
      replayed: false,
      riskTier: policyResult.riskTier,
      policyVersion: policyResult.policyVersion,
      agentId: agent.id,
    };
  }

  if (policyResult.decision === "PAUSE") {
    const existingPending = await t.one<ApprovalRow>(
      `SELECT * FROM approvals
       WHERE tenant_id = $1 AND agent_id = $2 AND request_id = $3
         AND action = $4 AND amount = $5 AND status = 'pending'
       ORDER BY requested_at DESC
       LIMIT 1`,
      [
        tenantId,
        agent.id,
        input.requestId,
        input.action,
        input.amount,
      ],
    );
    let approval: Approval;
    if (existingPending) {
      approval = mapApproval(existingPending);
    } else {
      const approvalId = randomId("apr");
      const expiresAt = new Date(
        now.getTime() + APPROVAL_TTL_SECONDS * 1000,
      ).toISOString();
      const row = await t.one<ApprovalRow>(
        `INSERT INTO approvals (
           id, tenant_id, agent_id, mandate_id, authorization_id, request_id,
           action, amount, payload, status, requested_at, expires_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9::jsonb, 'pending', $10::timestamptz, $11::timestamptz
         ) RETURNING *`,
        [
          approvalId,
          tenantId,
          agent.id,
          mandate?.id ?? null,
          authorizationId,
          input.requestId,
          input.action,
          input.amount,
          json({
            currency,
            rail: input.rail ?? null,
            counterparty: input.counterparty ?? null,
            description: input.description ?? null,
            metadata: input.metadata ?? null,
            reasons: policyResult.reasons,
          }),
          nowIso,
          expiresAt,
        ],
      );
      if (!row) throw new Error("Failed to create approval");
      approval = mapApproval(row);
    }

    await appendAuditEvent(t, tenantId, {
      actorType: "agent",
      actorId: agent.id,
      eventType: "approval.requested",
      action: input.action,
      amount: input.amount,
      decision: "PAUSE",
      requestId: input.requestId,
      agentId: agent.id,
      mandateId: mandate?.id ?? null,
      summary: `Approval requested for ${input.action} ${currency} ${input.amount}`,
      data: {
        approvalId: approval.id,
        authorizationId,
        expiresAt: approval.expires_at,
        reasons: policyResult.reasons,
      },
    });

    return {
      decision: "PAUSE",
      proceed: false,
      authorizationId,
      reasons: policyResult.reasons,
      receipt: null,
      approval: null,
      approvalId: approval.id,
      expiresAt: approval.expires_at,
      replayed: false,
      riskTier: policyResult.riskTier,
      policyVersion: policyResult.policyVersion,
      agentId: agent.id,
    };
  }

  await appendAuditEvent(t, tenantId, {
    actorType,
    actorId,
    eventType: "authorization.blocked",
    action: input.action,
    amount: input.amount,
    decision: "BLOCK",
    requestId: input.requestId,
    agentId: agent.id,
    mandateId: mandate?.id ?? null,
    summary: `Blocked ${input.action}: ${policyResult.reasons
      .map((reason) => reason.code)
      .join(", ")}`,
    data: {
      authorizationId,
      reasons: policyResult.reasons,
      riskTier: policyResult.riskTier,
      policyVersion: policyResult.policyVersion,
    },
  });

  return {
    decision: "BLOCK",
    proceed: false,
    authorizationId,
    reasons: policyResult.reasons,
    receipt: null,
    approval: null,
    replayed: false,
    riskTier: policyResult.riskTier,
    policyVersion: policyResult.policyVersion,
    agentId: agent.id,
  };
}

export async function authorizeRequest(
  input: AuthorizeInput,
): Promise<AuthorizeResult> {
  return tx((t) => authorizeInTransaction(t, input));
}

async function findAuthorizationForApproval(
  t: DbExecutor,
  tenantId: string,
  approval: Approval,
): Promise<Authorization | null> {
  if (approval.authorization_id) {
    const row = await t.one<AuthorizationRow>(
      `SELECT * FROM authorizations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, approval.authorization_id],
    );
    if (row) return mapAuthorization(row);
  }
  const row = await t.one<AuthorizationRow>(
    `SELECT * FROM authorizations
     WHERE tenant_id = $1 AND agent_id = $2 AND request_id = $3`,
    [tenantId, approval.agent_id, approval.request_id],
  );
  return row ? mapAuthorization(row) : null;
}

export async function decideApproval(
  input: DecideApprovalInput,
): Promise<DecideApprovalResult> {
  const now = resolveNow(input.now);
  const nowIso = now.toISOString();
  const tenantId = input.tenantId;
  const operator = resolveOperator(input.operator);

  return tx(async (t) => {
    const approvalRow = await t.one<ApprovalRow>(
      `SELECT * FROM approvals WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, input.approvalId],
    );
    if (!approvalRow) {
      return { ok: false, error: "not_found" };
    }
    let approval = mapApproval(approvalRow);

    if (approval.status !== "pending") {
      return {
        ok: false,
        error: "not_pending",
        status: approval.status,
        approval,
      };
    }

    const expiresMs = approval.expires_at
      ? Date.parse(approval.expires_at)
      : null;
    if (expiresMs !== null && expiresMs <= now.getTime()) {
      const expiredRow = await t.one<ApprovalRow>(
        `UPDATE approvals SET
           status = 'expired',
           decided_at = $3::timestamptz,
           decided_by = $4,
           decision_reason = COALESCE(decision_reason, 'expired')
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, approval.id, nowIso, operator.actorId],
      );
      approval = expiredRow ? mapApproval(expiredRow) : approval;
      const existingAuth = await findAuthorizationForApproval(
        t,
        tenantId,
        approval,
      );
      let authorization = existingAuth;
      if (existingAuth && existingAuth.decision !== "BLOCK") {
        const reasons: Reason[] = [
          ...existingAuth.reasons.filter(
            (reason) => reason.code !== "APPROVAL_EXPIRED",
          ),
          {
            code: "APPROVAL_EXPIRED",
            message: "Approval request expired before a decision",
          },
        ];
        const updatedAuthRow = await t.one<AuthorizationRow>(
          `UPDATE authorizations SET decision = 'BLOCK', reasons = $3::jsonb
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, existingAuth.id, json(reasons)],
        );
        authorization = updatedAuthRow
          ? mapAuthorization(updatedAuthRow)
          : { ...existingAuth, decision: "BLOCK", reasons };
      }
      await appendAuditEvent(t, tenantId, {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "approval.expired",
        action: approval.action,
        amount: approval.amount,
        decision: "BLOCK",
        requestId: approval.request_id,
        agentId: approval.agent_id,
        mandateId: approval.mandate_id,
        summary: `Approval ${approval.id} expired before decision`,
        data: {
          approvalId: approval.id,
          authorizationId: authorization?.id ?? null,
        },
      });
      return {
        ok: false,
        error: "expired",
        reasons: [
          {
            code: "APPROVAL_EXPIRED",
            message: "Approval request expired before a decision",
          },
        ],
        approval,
        authorization,
      };
    }

    if (input.decision === "deny") {
      const deniedRow = await t.one<ApprovalRow>(
        `UPDATE approvals SET
           status = 'denied',
           decided_at = $3::timestamptz,
           decided_by = $4,
           decision_reason = $5
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [
          tenantId,
          approval.id,
          nowIso,
          operator.actorId,
          input.reason ?? "Denied by operator",
        ],
      );
      approval = deniedRow ? mapApproval(deniedRow) : approval;
      const existingAuth = await findAuthorizationForApproval(
        t,
        tenantId,
        approval,
      );
      let authorization = existingAuth;
      if (existingAuth) {
        const reasons: Reason[] = [
          ...existingAuth.reasons,
          {
            code: "APPROVAL_DENIED",
            message: input.reason
              ? `Approval denied: ${input.reason}`
              : "Approval denied by operator",
          },
        ];
        const updatedAuthRow = await t.one<AuthorizationRow>(
          `UPDATE authorizations SET decision = 'BLOCK', reasons = $3::jsonb
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, existingAuth.id, json(reasons)],
        );
        authorization = updatedAuthRow
          ? mapAuthorization(updatedAuthRow)
          : { ...existingAuth, decision: "BLOCK", reasons };
      }
      await appendAuditEvent(t, tenantId, {
        actorType: operator.actorType,
        actorId: operator.actorId,
        eventType: "approval.denied",
        action: approval.action,
        amount: approval.amount,
        decision: "BLOCK",
        requestId: approval.request_id,
        agentId: approval.agent_id,
        mandateId: approval.mandate_id,
        summary: `Approval ${approval.id} denied for ${approval.action}`,
        data: {
          approvalId: approval.id,
          authorizationId: authorization?.id ?? null,
          reason: input.reason ?? null,
        },
      });
      return {
        ok: true,
        approval,
        authorization,
        receipt: null,
      };
    }

    const agentRow = await t.one<AgentRow>(
      `SELECT id, tenant_id, name, kind, status FROM agents
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, approval.agent_id],
    );
    const agent: PolicyAgent | null = agentRow
      ? {
          id: agentRow.id,
          status: agentRow.status,
          name: agentRow.name,
          kind: agentRow.kind,
        }
      : null;
    const mandate = await loadMandate(t, tenantId, approval.agent_id, now);
    const killSwitches = await loadKillSwitches(
      t,
      tenantId,
      approval.agent_id,
    );
    const velocity = await getDailyVelocity(
      tenantId,
      approval.agent_id,
      now,
      t,
    );
    const spentThisMonth = await monthSpent(
      tenantId,
      approval.agent_id,
      now,
      t,
    );
    const rail =
      typeof approval.payload.rail === "string"
        ? approval.payload.rail
        : undefined;
    const currency =
      typeof approval.payload.currency === "string"
        ? approval.payload.currency
        : "INR";

    const policyResult = evaluateAuthorization(
      {
        agentId: approval.agent_id,
        action: approval.action,
        amount: approval.amount,
        rail,
        currency,
        requestId: approval.request_id,
      },
      {
        agent,
        mandate,
        killSwitches,
        context: {
          now,
          todaySpent: velocity.spent,
          todayCount: velocity.txCount,
          monthSpent: spentThisMonth,
          approval: {
            id: approval.id,
            status: "approved",
            action: approval.action,
            amount: approval.amount,
            expiresAt: approval.expires_at,
          },
        },
      },
    );

    const failApproval = async (
      reasons: Reason[],
    ): Promise<DecideApprovalResult> => {
      const failedRow = await t.one<ApprovalRow>(
        `UPDATE approvals SET
           status = 'denied',
           decided_at = $3::timestamptz,
           decided_by = $4,
           decision_reason = $5
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [
          tenantId,
          approval.id,
          nowIso,
          operator.actorId,
          `Re-check failed: ${reasons.map((reason) => reason.code).join(", ")}`,
        ],
      );
      approval = failedRow ? mapApproval(failedRow) : approval;
      let authorization = await findAuthorizationForApproval(
        t,
        tenantId,
        approval,
      );
      if (authorization) {
        const updatedAuthRow = await t.one<AuthorizationRow>(
          `UPDATE authorizations SET decision = 'BLOCK', reasons = $3::jsonb
           WHERE tenant_id = $1 AND id = $2 RETURNING *`,
          [tenantId, authorization.id, json(reasons)],
        );
        authorization = updatedAuthRow
          ? mapAuthorization(updatedAuthRow)
          : { ...authorization, decision: "BLOCK", reasons };
      }
      await appendAuditEvent(t, tenantId, {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "approval.recheck_failed",
        action: approval.action,
        amount: approval.amount,
        decision: "BLOCK",
        requestId: approval.request_id,
        agentId: approval.agent_id,
        mandateId: approval.mandate_id,
        summary: `Approval ${approval.id} re-check failed: ${reasons
          .map((reason) => reason.code)
          .join(", ")}`,
        data: {
          approvalId: approval.id,
          authorizationId: authorization?.id ?? null,
          reasons,
          riskTier: policyResult.riskTier,
          policyVersion: policyResult.policyVersion,
        },
      });
      return {
        ok: false,
        error: "conflict",
        reasons,
        approval,
        authorization,
      };
    };

    if (policyResult.decision !== "ALLOW") {
      return failApproval(policyResult.reasons);
    }

    try {
      await reserveDailyVelocity(
        t,
        tenantId,
        approval.agent_id,
        approval.amount,
        now,
        mandate?.daily_cap,
      );
    } catch (error) {
      if (error instanceof VelocityExceeded) {
        return failApproval([
          {
            code: "DAILY_CAP_EXCEEDED",
            message: error.message,
          },
        ]);
      }
      throw error;
    }

    let authorization = await findAuthorizationForApproval(t, tenantId, approval);
    if (!authorization) {
      const authId = randomId("auth");
      const createdRow = await t.one<AuthorizationRow>(
        `INSERT INTO authorizations (
           id, tenant_id, agent_id, mandate_id, request_id, action, amount,
           currency, rail, counterparty, metadata, decision, reasons,
           evaluated_policy_version, receipt_id, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11::jsonb, 'PAUSE', $12::jsonb,
           $13, NULL, $14::timestamptz
         ) RETURNING *`,
        [
          authId,
          tenantId,
          approval.agent_id,
          approval.mandate_id,
          approval.request_id,
          approval.action,
          approval.amount,
          currency,
          rail ?? null,
          typeof approval.payload.counterparty === "string"
            ? approval.payload.counterparty
            : null,
          approval.payload.metadata
            ? json(approval.payload.metadata)
            : null,
          json(policyResult.reasons),
          policyResult.policyVersion,
          approval.requested_at,
        ],
      );
      if (!createdRow) throw new Error("Failed to create authorization");
      authorization = mapAuthorization(createdRow);
    }

    const receipt = await issueReceipt(t, {
      tenantId,
      agentId: approval.agent_id,
      mandateId: mandate?.id ?? approval.mandate_id ?? null,
      authorizationId: authorization.id,
      requestId: approval.request_id,
      action: approval.action,
      amount: approval.amount,
      currency,
      now,
    });

    const updatedAuthRow = await t.one<AuthorizationRow>(
      `UPDATE authorizations SET
         decision = 'ALLOW',
         reasons = $3::jsonb,
         receipt_id = $4,
         evaluated_policy_version = $5
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        tenantId,
        authorization.id,
        json(policyResult.reasons),
        receipt.id,
        policyResult.policyVersion,
      ],
    );
    if (updatedAuthRow) authorization = mapAuthorization(updatedAuthRow);

    const approvedRow = await t.one<ApprovalRow>(
      `UPDATE approvals SET
         status = 'approved',
         decided_at = $3::timestamptz,
         decided_by = $4,
         decision_reason = $5
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        tenantId,
        approval.id,
        nowIso,
        operator.actorId,
        input.reason ?? null,
      ],
    );
    if (approvedRow) approval = mapApproval(approvedRow);

    await appendAuditEvent(t, tenantId, {
      actorType: operator.actorType,
      actorId: operator.actorId,
      eventType: "approval.approved",
      action: approval.action,
      amount: approval.amount,
      decision: "ALLOW",
      requestId: approval.request_id,
      agentId: approval.agent_id,
      mandateId: approval.mandate_id,
      summary: `Approval ${approval.id} approved for ${approval.action}`,
      data: {
        approvalId: approval.id,
        authorizationId: authorization.id,
        receiptId: receipt.id,
        reason: input.reason ?? null,
        reasons: policyResult.reasons,
      },
    });

    await appendAuditEvent(t, tenantId, {
      actorType: "system",
      actorId: "ddashagent",
      eventType: "receipt.issued",
      action: approval.action,
      amount: approval.amount,
      decision: "ALLOW",
      requestId: approval.request_id,
      agentId: approval.agent_id,
      mandateId: mandate?.id ?? approval.mandate_id ?? null,
      summary: `Signed receipt ${receipt.id} issued for ${approval.action}`,
      data: {
        receiptId: receipt.id,
        authorizationId: authorization.id,
        approvalId: approval.id,
        expiresAt: receipt.expires_at,
      },
    });

    return {
      ok: true,
      approval,
      authorization,
      receipt,
    };
  });
}

export async function expireStaleApprovals(
  tenantId: string,
  nowInput: Date | string | number = new Date(),
): Promise<number> {
  const now = resolveNow(nowInput);
  const nowIso = now.toISOString();
  return tx(async (t) => {
    const stale = await t.query<ApprovalRow>(
      `SELECT * FROM approvals
       WHERE tenant_id = $1 AND status = 'pending'
         AND expires_at IS NOT NULL AND expires_at <= $2::timestamptz
       FOR UPDATE`,
      [tenantId, nowIso],
    );
    let expired = 0;
    for (const raw of stale.rows) {
      const approval = mapApproval(raw);
      await t.query(
        `UPDATE approvals SET
           status = 'expired',
           decided_at = $3::timestamptz,
           decision_reason = COALESCE(decision_reason, 'expired')
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, approval.id, nowIso],
      );
      const existingAuth = await findAuthorizationForApproval(
        t,
        tenantId,
        approval,
      );
      if (existingAuth && existingAuth.decision !== "BLOCK") {
        const reasons: Reason[] = [
          ...existingAuth.reasons.filter(
            (reason) => reason.code !== "APPROVAL_EXPIRED",
          ),
          {
            code: "APPROVAL_EXPIRED",
            message: "Approval request expired before a decision",
          },
        ];
        await t.query(
          `UPDATE authorizations SET decision = 'BLOCK', reasons = $3::jsonb
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, existingAuth.id, json(reasons)],
        );
      }
      await appendAuditEvent(t, tenantId, {
        actorType: "system",
        actorId: "ddashagent",
        eventType: "approval.expired",
        action: approval.action,
        amount: approval.amount,
        decision: "BLOCK",
        requestId: approval.request_id,
        agentId: approval.agent_id,
        mandateId: approval.mandate_id,
        summary: `Approval ${approval.id} expired`,
        data: {
          approvalId: approval.id,
          authorizationId: existingAuth?.id ?? null,
        },
      });
      expired += 1;
    }
    return expired;
  });
}

export async function listApprovals(
  tenantId: string,
  options: { status?: ApprovalStatus; limit?: number } = {},
): Promise<Approval[]> {
  if (options.status === "pending" || options.status === undefined) {
    await expireStaleApprovals(tenantId);
  }
  const db = await getDb();
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 100), 1), 500);
  const params: unknown[] = [tenantId];
  let where = `tenant_id = $1`;
  if (options.status) {
    params.push(options.status);
    where += ` AND status = $${params.length}`;
  }
  params.push(limit);
  const result = await db.query<ApprovalRow>(
    `SELECT * FROM approvals WHERE ${where}
     ORDER BY requested_at DESC LIMIT $${params.length}`,
    params,
  );
  return result.rows.map(mapApproval);
}

export async function getApprovalById(
  tenantId: string,
  approvalId: string,
): Promise<Approval | null> {
  const db = await getDb();
  const row = await db.one<ApprovalRow>(
    `SELECT * FROM approvals WHERE tenant_id = $1 AND id = $2`,
    [tenantId, approvalId],
  );
  return row ? mapApproval(row) : null;
}

export async function listAuthorizations(
  tenantId: string,
  options: { agentId?: string; limit?: number } = {},
): Promise<Authorization[]> {
  const db = await getDb();
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 100), 1), 500);
  const params: unknown[] = [tenantId];
  let where = `tenant_id = $1`;
  if (options.agentId) {
    params.push(options.agentId);
    where += ` AND agent_id = $${params.length}`;
  }
  params.push(limit);
  const result = await db.query<AuthorizationRow>(
    `SELECT * FROM authorizations WHERE ${where}
     ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  return result.rows.map(mapAuthorization);
}

export async function verifyReceipt(
  input: VerifyReceiptInput,
): Promise<VerifyReceiptResult> {
  const receiptId =
    input.receipt_id ??
    (typeof input.receipt === "string"
      ? input.receipt
      : input.receipt?.receipt_id ?? input.receipt?.id);
  if (!receiptId) {
    return { ok: false, valid: false, reason: "missing_receipt_id" };
  }

  const db = await getDb();
  const row = await db.one<ReceiptRow>(
    `SELECT * FROM receipts WHERE id = $1`,
    [receiptId],
  );
  if (!row) {
    return { ok: false, valid: false, receipt_id: receiptId, reason: "not_found" };
  }

  if (input.tenant_id !== undefined && input.tenant_id !== row.tenant_id) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "tenant_mismatch",
    };
  }

  const expiresAt = isoRequired(row.expires_at);
  const issuedAt = isoRequired(row.issued_at);
  if (Date.now() > Date.parse(expiresAt)) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "expired",
    };
  }

  const payloadFromRow = {
    receipt_id: row.id,
    tenant_id: row.tenant_id,
    authorization_id: row.authorization_id ?? null,
    request_id: row.request_id,
    agent_id: row.agent_id,
    mandate_id: row.mandate_id ?? null,
    action: row.action,
    amount: Number(row.amount),
    currency: row.currency,
    issued_at: issuedAt,
    expires_at: expiresAt,
  };
  const storedPayload = parseRecord(row.payload);
  if (canonicalize(storedPayload) !== canonicalize(payloadFromRow)) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "payload_mismatch",
    };
  }

  let publicKeys;
  try {
    publicKeys = await getTenantPublicKeys(row.tenant_id);
  } catch {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "unknown_tenant_key",
    };
  }

  if (row.public_key_fingerprint !== publicKeyFingerprint(publicKeys)) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "key_fingerprint_mismatch",
    };
  }

  let valid = false;
  try {
    valid = verifyHybrid(
      payloadFromRow,
      parseSignature(row.signature),
      publicKeys,
    );
  } catch {
    valid = false;
  }
  if (!valid) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "invalid_signature",
    };
  }

  if (input.action !== undefined && input.action !== row.action) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "action_mismatch",
    };
  }
  if (
    input.amount !== undefined &&
    Number(input.amount) !== Number(row.amount)
  ) {
    return {
      ok: false,
      valid: false,
      receipt_id: receiptId,
      reason: "amount_mismatch",
    };
  }

  return {
    ok: true,
    valid: true,
    receipt_id: receiptId,
    action: row.action,
    amount: Number(row.amount),
    currency: row.currency,
    expires_at: expiresAt,
    issued_at: issuedAt,
    tenant_id: row.tenant_id,
  };
}

export function verifyReceiptFingerprint(publicKeys: {
  ed25519: string;
  mlDsa65: string;
}): string {
  return publicKeyFingerprint(publicKeys);
}

export function receiptPayloadHash(payload: unknown): string {
  return sha256Hex(payload);
}

export async function getReceiptById(
  tenantId: string,
  receiptId: string,
): Promise<Receipt | null> {
  const db = await getDb();
  const row = await db.one<ReceiptRow>(
    `SELECT * FROM receipts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, receiptId],
  );
  return row ? mapReceipt(row) : null;
}

export async function getAuthorizationById(
  tenantId: string,
  authorizationId: string,
): Promise<Authorization | null> {
  const db = await getDb();
  const row = await db.one<AuthorizationRow>(
    `SELECT * FROM authorizations WHERE tenant_id = $1 AND id = $2`,
    [tenantId, authorizationId],
  );
  return row ? mapAuthorization(row) : null;
}

export async function getAuthorizationByRequestId(
  tenantId: string,
  agentId: string,
  requestId: string,
): Promise<Authorization | null> {
  const db = await getDb();
  const row = await db.one<AuthorizationRow>(
    `SELECT * FROM authorizations
     WHERE tenant_id = $1 AND agent_id = $2 AND request_id = $3`,
    [tenantId, agentId, requestId],
  );
  return row ? mapAuthorization(row) : null;
}

export function isAllowedResult(result: AuthorizeResult): boolean {
  return result.decision === "ALLOW" && result.proceed;
}

export function serializeAuthorization(result: AuthorizeResult): string {
  return JSON.stringify(result);
}
