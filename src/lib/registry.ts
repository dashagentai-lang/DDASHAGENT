import { getDb, json, parseJson, type DbExecutor } from "./db.js";
import {
  base64Decode,
  generateApiKey,
  signHybrid,
  verifyHybrid,
  randomId,
  type HybridSignature,
} from "./crypto.js";
import { sha256Hex } from "./canonical.js";
import {
  AgentInputSchema,
  MandateInputSchema,
  parseOrThrow,
  type AgentInput,
  type MandateInput,
  type MandateStatus,
  type RiskTier,
} from "./validate.js";
import { getTenantKeyMaterial, getTenantPublicKeys } from "./tenant.js";

export type AgentStatus = "active" | "paused" | "revoked";

export type Agent = {
  id: string;
  tenant_id: string;
  name: string;
  kind: string;
  description: string | null;
  status: AgentStatus;
  api_key_prefix: string;
  api_key_last4: string;
  api_key_expires_at: string | null;
  api_key_rotated_at: string;
  request_signature_required: boolean;
  request_signing_public_key: string | null;
  created_at: string;
  updated_at: string;
};

export type Mandate = {
  id: string;
  tenant_id: string;
  agent_id: string;
  name: string;
  status: MandateStatus;
  allowed_actions: string[];
  allowed_rails: string[];
  per_txn_cap: number;
  daily_cap: number;
  monthly_cap: number | null;
  approval_threshold: number;
  require_human_actions: string[];
  risk_tier: RiskTier;
  valid_from: string | null;
  valid_until: string | null;
  version: number;
  signature: HybridSignature | null;
  payload_hash: string | null;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
};

type AgentRow = {
  id: string;
  tenant_id: string;
  name: string;
  kind: string;
  description: string | null;
  status: AgentStatus;
  api_key_hash: string;
  api_key_prefix: string;
  api_key_last4: string;
  api_key_expires_at: Date | string | null;
  api_key_rotated_at: Date | string;
  request_signature_required: boolean;
  request_signing_public_key: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type MandateRow = {
  id: string;
  tenant_id: string;
  agent_id: string;
  name: string;
  status: MandateStatus;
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
  signature: unknown;
  payload_hash: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  revoked_at: Date | string | null;
  revoked_reason: string | null;
};

export type MandateUpdateInput = Partial<
  Omit<MandateInput, "agent_id">
>;

const DEFAULT_KEY_TTL_DAYS = 90;

function iso(value: Date | string | null | undefined): string | null {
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

function parseSignature(value: unknown): HybridSignature | null {
  if (value === null || value === undefined) return null;
  try {
    const parsed = parseJson<HybridSignature | null>(value);
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.ed25519 !== "string" || typeof parsed.mlDsa65 !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function mapAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    name: row.name,
    kind: row.kind,
    description: row.description,
    status: row.status,
    api_key_prefix: row.api_key_prefix,
    api_key_last4: row.api_key_last4,
    api_key_expires_at: iso(row.api_key_expires_at),
    api_key_rotated_at: isoRequired(row.api_key_rotated_at),
    request_signature_required: Boolean(row.request_signature_required),
    request_signing_public_key: row.request_signing_public_key,
    created_at: isoRequired(row.created_at),
    updated_at: isoRequired(row.updated_at),
  };
}

function mapMandate(row: MandateRow): Mandate {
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
    signature: parseSignature(row.signature),
    payload_hash: row.payload_hash,
    created_at: isoRequired(row.created_at),
    updated_at: isoRequired(row.updated_at),
    revoked_at: iso(row.revoked_at),
    revoked_reason: row.revoked_reason,
  };
}

export async function listAgents(tenantId: string): Promise<Agent[]> {
  const db = await getDb();
  const result = await db.query<AgentRow>(
    `SELECT * FROM agents WHERE tenant_id = $1 ORDER BY created_at ASC, id ASC`,
    [tenantId],
  );
  return result.rows.map(mapAgent);
}

export async function getAgentById(
  tenantId: string,
  agentId: string,
): Promise<Agent | null> {
  const db = await getDb();
  const row = await db.one<AgentRow>(
    `SELECT * FROM agents WHERE tenant_id = $1 AND id = $2`,
    [tenantId, agentId],
  );
  return row ? mapAgent(row) : null;
}

export async function createAgent(
  tenantId: string,
  input: AgentInput,
): Promise<{ agent: Agent; apiKey: string }> {
  const parsed = parseOrThrow(AgentInputSchema, input);
  const material = generateApiKey("ag_live_");
  const id = randomId("agt");
  const now = new Date();
  const expires = new Date(
    now.getTime() + DEFAULT_KEY_TTL_DAYS * 24 * 60 * 60 * 1000,
  );
  const db = await getDb();
  const row = await db.one<AgentRow>(
    `INSERT INTO agents (
       id, tenant_id, name, kind, description, status,
       api_key_hash, api_key_prefix, api_key_last4,
       api_key_expires_at, api_key_rotated_at,
       request_signature_required, request_signing_public_key,
       created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, 'active',
       $6, $7, $8,
       $9::timestamptz, $10::timestamptz,
       FALSE, NULL,
       $10::timestamptz, $10::timestamptz
     ) RETURNING *`,
    [
      id,
      tenantId,
      parsed.name,
      parsed.kind,
      parsed.description ?? null,
      material.hash,
      material.prefix,
      material.last4,
      expires.toISOString(),
      now.toISOString(),
    ],
  );
  if (!row) throw new Error("Failed to create agent");
  return { agent: mapAgent(row), apiKey: material.key };
}

export async function rotateAgentKey(
  tenantId: string,
  agentId: string,
  expiresInDays = DEFAULT_KEY_TTL_DAYS,
): Promise<{ agent: Agent; apiKey: string } | null> {
  const material = generateApiKey("ag_live_");
  const now = new Date();
  const expires = new Date(
    now.getTime() + Math.max(1, expiresInDays) * 24 * 60 * 60 * 1000,
  );
  const db = await getDb();
  const row = await db.one<AgentRow>(
    `UPDATE agents SET
       api_key_hash = $3,
       api_key_prefix = $4,
       api_key_last4 = $5,
       api_key_expires_at = $6::timestamptz,
       api_key_rotated_at = $7::timestamptz,
       updated_at = $7::timestamptz
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [
      tenantId,
      agentId,
      material.hash,
      material.prefix,
      material.last4,
      expires.toISOString(),
      now.toISOString(),
    ],
  );
  if (!row) return null;
  return { agent: mapAgent(row), apiKey: material.key };
}

export async function setAgentStatus(
  tenantId: string,
  agentId: string,
  status: AgentStatus,
): Promise<Agent | null> {
  if (!["active", "paused", "revoked"].includes(status)) {
    throw new Error(`Invalid agent status: ${String(status)}`);
  }
  const db = await getDb();
  const row = await db.one<AgentRow>(
    `UPDATE agents SET status = $3, updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [tenantId, agentId, status],
  );
  return row ? mapAgent(row) : null;
}

export async function updateAgentRequestSignature(
  tenantId: string,
  agentId: string,
  input: { required: boolean; publicKey?: string | null },
): Promise<Agent | null> {
  const existing = await getAgentById(tenantId, agentId);
  if (!existing) return null;

  const hasPublicKey = Object.prototype.hasOwnProperty.call(input, "publicKey");
  const publicKey = hasPublicKey
    ? input.publicKey ?? null
    : existing.request_signing_public_key;

  if (publicKey !== null) {
    let decoded: Uint8Array;
    try {
      decoded = base64Decode(publicKey);
    } catch {
      throw new Error("Request signing public key must be valid base64");
    }
    if (decoded.length !== 32) {
      throw new Error("Request signing public key must be a 32-byte Ed25519 key");
    }
  }
  if (input.required && !publicKey) {
    throw new Error("A public key is required when request signatures are enabled");
  }

  const db = await getDb();
  const row = await db.one<AgentRow>(
    `UPDATE agents SET
       request_signature_required = $3,
       request_signing_public_key = $4,
       updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [tenantId, agentId, Boolean(input.required), publicKey],
  );
  return row ? mapAgent(row) : null;
}

export function mandateSigningPayload(mandate: Mandate): Record<string, unknown> {
  return {
    id: mandate.id,
    tenant_id: mandate.tenant_id,
    agent_id: mandate.agent_id,
    name: mandate.name,
    allowed_actions: [...mandate.allowed_actions].sort(),
    allowed_rails: [...mandate.allowed_rails].sort(),
    per_txn_cap: Number(mandate.per_txn_cap),
    daily_cap: Number(mandate.daily_cap),
    monthly_cap:
      mandate.monthly_cap === null || mandate.monthly_cap === undefined
        ? null
        : Number(mandate.monthly_cap),
    approval_threshold: Number(mandate.approval_threshold),
    require_human_actions: [...mandate.require_human_actions].sort(),
    risk_tier: mandate.risk_tier,
    valid_from: mandate.valid_from ?? null,
    valid_until: mandate.valid_until ?? null,
    version: Number(mandate.version),
  };
}

export async function createMandate(
  tenantId: string,
  input: MandateInput,
): Promise<Mandate> {
  const parsed = parseOrThrow(MandateInputSchema, input);
  const db = await getDb();
  const agent = await db.one<{ id: string }>(
    `SELECT id FROM agents WHERE tenant_id = $1 AND id = $2`,
    [tenantId, parsed.agent_id],
  );
  if (!agent) {
    throw new Error(
      `Agent ${parsed.agent_id} does not belong to tenant ${tenantId}`,
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const id = randomId("mnd");
  const validFrom = parsed.valid_from
    ? new Date(parsed.valid_from).toISOString()
    : null;
  const validUntil = parsed.valid_until
    ? new Date(parsed.valid_until).toISOString()
    : null;
  const draft: Mandate = {
    id,
    tenant_id: tenantId,
    agent_id: parsed.agent_id,
    name: parsed.name,
    status: parsed.status ?? "active",
    allowed_actions: parsed.allowed_actions,
    allowed_rails: parsed.allowed_rails ?? [],
    per_txn_cap: parsed.per_txn_cap,
    daily_cap: parsed.daily_cap,
    monthly_cap: parsed.monthly_cap ?? null,
    approval_threshold: parsed.approval_threshold,
    require_human_actions: parsed.require_human_actions ?? [],
    risk_tier: parsed.risk_tier,
    valid_from: validFrom,
    valid_until: validUntil,
    version: 1,
    signature: null,
    payload_hash: null,
    created_at: nowIso,
    updated_at: nowIso,
    revoked_at: null,
    revoked_reason: null,
  };

  const payload = mandateSigningPayload(draft);
  const material = await getTenantKeyMaterial(tenantId);
  const signature = signHybrid(payload, material.privateKeys);
  const payloadHash = sha256Hex(payload);

  const row = await db.one<MandateRow>(
    `INSERT INTO mandates (
       id, tenant_id, agent_id, name, status, allowed_actions, allowed_rails,
       per_txn_cap, daily_cap, monthly_cap, approval_threshold,
       require_human_actions, risk_tier, valid_from, valid_until, version,
       signature, payload_hash, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb,
       $8, $9, $10, $11,
       $12::jsonb, $13, $14::timestamptz, $15::timestamptz, $16,
       $17::jsonb, $18, $19::timestamptz, $19::timestamptz
     ) RETURNING *`,
    [
      id,
      tenantId,
      parsed.agent_id,
      parsed.name,
      draft.status,
      json(draft.allowed_actions),
      json(draft.allowed_rails),
      draft.per_txn_cap,
      draft.daily_cap,
      draft.monthly_cap,
      draft.approval_threshold,
      json(draft.require_human_actions),
      draft.risk_tier,
      draft.valid_from,
      draft.valid_until,
      draft.version,
      json(signature),
      payloadHash,
      nowIso,
    ],
  );
  if (!row) throw new Error("Failed to create mandate");
  return mapMandate(row);
}

export async function updateMandate(
  tenantId: string,
  mandateId: string,
  input: MandateUpdateInput,
): Promise<Mandate | null> {
  const existing = await getMandateById(tenantId, mandateId);
  if (!existing) return null;

  const merged = {
    agent_id: existing.agent_id,
    name: input.name ?? existing.name,
    allowed_actions: input.allowed_actions ?? existing.allowed_actions,
    allowed_rails:
      input.allowed_rails !== undefined
        ? input.allowed_rails
        : existing.allowed_rails,
    per_txn_cap: input.per_txn_cap ?? existing.per_txn_cap,
    daily_cap: input.daily_cap ?? existing.daily_cap,
    monthly_cap:
      input.monthly_cap !== undefined
        ? input.monthly_cap
        : existing.monthly_cap,
    approval_threshold:
      input.approval_threshold ?? existing.approval_threshold,
    require_human_actions:
      input.require_human_actions ?? existing.require_human_actions,
    valid_from:
      input.valid_from !== undefined
        ? input.valid_from ?? undefined
        : existing.valid_from ?? undefined,
    valid_until:
      input.valid_until !== undefined
        ? input.valid_until ?? undefined
        : existing.valid_until ?? undefined,
    status: input.status ?? existing.status,
    risk_tier: input.risk_tier ?? existing.risk_tier,
  };
  const parsed = parseOrThrow(MandateInputSchema, merged);
  const nowIso = new Date().toISOString();
  const validFrom = parsed.valid_from
    ? new Date(parsed.valid_from).toISOString()
    : null;
  const validUntil = parsed.valid_until
    ? new Date(parsed.valid_until).toISOString()
    : null;

  const draft: Mandate = {
    ...existing,
    name: parsed.name,
    status: parsed.status ?? existing.status,
    allowed_actions: parsed.allowed_actions,
    allowed_rails: parsed.allowed_rails ?? [],
    per_txn_cap: parsed.per_txn_cap,
    daily_cap: parsed.daily_cap,
    monthly_cap: parsed.monthly_cap ?? null,
    approval_threshold: parsed.approval_threshold,
    require_human_actions: parsed.require_human_actions ?? [],
    risk_tier: parsed.risk_tier,
    valid_from: validFrom,
    valid_until: validUntil,
    version: existing.version + 1,
    updated_at: nowIso,
  };

  const payload = mandateSigningPayload(draft);
  const material = await getTenantKeyMaterial(tenantId);
  const signature = signHybrid(payload, material.privateKeys);
  const payloadHash = sha256Hex(payload);

  const db = await getDb();
  const row = await db.one<MandateRow>(
    `UPDATE mandates SET
       name = $3,
       status = $4,
       allowed_actions = $5::jsonb,
       allowed_rails = $6::jsonb,
       per_txn_cap = $7,
       daily_cap = $8,
       monthly_cap = $9,
       approval_threshold = $10,
       require_human_actions = $11::jsonb,
       risk_tier = $12,
       valid_from = $13::timestamptz,
       valid_until = $14::timestamptz,
       version = $15,
       signature = $16::jsonb,
       payload_hash = $17,
       updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [
      tenantId,
      mandateId,
      draft.name,
      draft.status,
      json(draft.allowed_actions),
      json(draft.allowed_rails),
      draft.per_txn_cap,
      draft.daily_cap,
      draft.monthly_cap,
      draft.approval_threshold,
      json(draft.require_human_actions),
      draft.risk_tier,
      draft.valid_from,
      draft.valid_until,
      draft.version,
      json(signature),
      payloadHash,
    ],
  );
  return row ? mapMandate(row) : null;
}

export async function revokeMandate(
  tenantId: string,
  mandateId: string,
  reason: string,
): Promise<Mandate | null> {
  const db = await getDb();
  const row = await db.one<MandateRow>(
    `UPDATE mandates SET
       status = 'revoked',
       revoked_at = NOW(),
       revoked_reason = $3,
       updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING *`,
    [tenantId, mandateId, reason],
  );
  return row ? mapMandate(row) : null;
}

function coerceMandate(mandate: Mandate): Mandate {
  return {
    ...mandate,
    allowed_actions: parseStringArray(mandate.allowed_actions),
    allowed_rails: parseStringArray(mandate.allowed_rails),
    require_human_actions: parseStringArray(mandate.require_human_actions),
    per_txn_cap: Number(mandate.per_txn_cap),
    daily_cap: Number(mandate.daily_cap),
    monthly_cap:
      mandate.monthly_cap === null || mandate.monthly_cap === undefined
        ? null
        : Number(mandate.monthly_cap),
    approval_threshold: Number(mandate.approval_threshold),
    version: Number(mandate.version),
    signature: parseSignature(mandate.signature),
  };
}

export async function verifyMandateSignature(
  mandate: Mandate,
  tenantId?: string,
): Promise<boolean> {
  try {
    const normalized = coerceMandate(mandate);
    const resolvedTenantId = tenantId ?? normalized.tenant_id;
    if (!resolvedTenantId) return false;
    if (!normalized.signature) return false;
    const payload = mandateSigningPayload(normalized);
    if (
      normalized.payload_hash &&
      sha256Hex(payload) !== normalized.payload_hash
    ) {
      return false;
    }
    const publicKeys = await getTenantPublicKeys(resolvedTenantId);
    return verifyHybrid(payload, normalized.signature, publicKeys);
  } catch {
    return false;
  }
}

export async function listMandates(
  tenantId: string,
  options: { agentId?: string; status?: MandateStatus } = {},
): Promise<Mandate[]> {
  const db = await getDb();
  const conditions = ["tenant_id = $1"];
  const params: unknown[] = [tenantId];
  if (options.agentId) {
    params.push(options.agentId);
    conditions.push(`agent_id = $${params.length}`);
  }
  if (options.status) {
    params.push(options.status);
    conditions.push(`status = $${params.length}`);
  }
  const result = await db.query<MandateRow>(
    `SELECT * FROM mandates
     WHERE ${conditions.join(" AND ")}
     ORDER BY created_at DESC, version DESC`,
    params,
  );
  return result.rows.map(mapMandate);
}

export async function getMandateById(
  tenantId: string,
  mandateId: string,
): Promise<Mandate | null> {
  const db = await getDb();
  const row = await db.one<MandateRow>(
    `SELECT * FROM mandates WHERE tenant_id = $1 AND id = $2`,
    [tenantId, mandateId],
  );
  return row ? mapMandate(row) : null;
}

export async function ensureSignedMandates(tenantId: string): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const material = await getTenantKeyMaterial(tenantId, tx);
    const result = await tx.query<MandateRow>(
      `SELECT * FROM mandates WHERE tenant_id = $1 ORDER BY created_at ASC`,
      [tenantId],
    );
    let updated = 0;
    for (const raw of result.rows) {
      const mandate = mapMandate(raw);
      const payload = mandateSigningPayload(mandate);
      const currentHash = sha256Hex(payload);
      const valid =
        mandate.signature !== null &&
        mandate.payload_hash === currentHash &&
        verifyHybrid(payload, mandate.signature, material.publicKeys);
      if (valid) continue;
      const signature = signHybrid(payload, material.privateKeys);
      await tx.query(
        `UPDATE mandates SET signature = $3::jsonb, payload_hash = $4, updated_at = NOW()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, mandate.id, json(signature), currentHash],
      );
      updated += 1;
    }
    return updated;
  });
}

export function agentKeyExpiry(agent: Agent): Date | null {
  return agent.api_key_expires_at ? new Date(agent.api_key_expires_at) : null;
}
