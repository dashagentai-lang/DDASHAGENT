import { getDb, json, parseJson, tx, type DbExecutor } from "./db.js";
import { randomId } from "./crypto.js";
import { sha256Hex, sha3_256Hex } from "./canonical.js";
import { signHybrid, verifyHybrid, type HybridSignature } from "./crypto.js";
import {
  getTenantKeyMaterial,
  getTenantPublicKeys,
  publicKeyFingerprint,
} from "./tenant.js";

export const CHECKPOINT_EVERY = 5;
export const AUDIT_FRAMEWORKS = [
  "RBI/2026-27/327",
  "MeitY Dec 2026 Consultation",
] as const;
export const AUDIT_EXPORT_NOTE =
  "Technical audit trail export for operator review. It does not constitute a compliance certification, regulatory filing, or legal attestation.";

export type AuditActorType = "agent" | "owner" | "operator" | "system";

export type AuditEventInput = {
  actorType: AuditActorType;
  actorId?: string | null;
  eventType: string;
  action?: string | null;
  amount?: number | null;
  decision?: string | null;
  requestId?: string | null;
  agentId?: string | null;
  mandateId?: string | null;
  summary: string;
  data?: Record<string, unknown>;
  ts?: Date | string | number;
};

export type CheckpointSignature = {
  seq: number;
  entryHash: string;
  signature: HybridSignature;
  publicKeyFingerprint: string;
  signedAt: string;
};

export type AuditEventRow = {
  id: string;
  tenant_id: string;
  seq: number;
  ts: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  event_type: string;
  action: string | null;
  amount: number | null;
  decision: string | null;
  request_id: string | null;
  agent_id: string | null;
  mandate_id: string | null;
  summary: string;
  data: Record<string, unknown>;
  prev_hash: string;
  entry_hash: string;
  sha3_hash: string | null;
  checkpoint_signature: CheckpointSignature | null;
  created_at: string;
};

type AuditRawRow = {
  id: string;
  tenant_id: string;
  seq: number | string;
  ts: Date | string;
  actor_type: AuditActorType;
  actor_id: string | null;
  event_type: string;
  action: string | null;
  amount: number | string | null;
  decision: string | null;
  request_id: string | null;
  agent_id: string | null;
  mandate_id: string | null;
  summary: string;
  data: unknown;
  prev_hash: string;
  entry_hash: string;
  sha3_hash: string | null;
  checkpoint_signature: unknown;
  created_at: Date | string;
};

type AuditCore = {
  tenantId: string;
  seq: number;
  ts: string;
  actorType: AuditActorType;
  actorId: string | null;
  eventType: string;
  action: string | null;
  amount: number | null;
  decision: string | null;
  requestId: string | null;
  agentId: string | null;
  mandateId: string | null;
  summary: string;
  data: Record<string, unknown>;
  prevHash: string;
};

export type AuditVerificationResult = {
  ok: boolean;
  entries: number;
  checkpoints: number;
  errors: string[];
};

export function genesisHash(tenantId: string): string {
  return sha256Hex(`ddashagent:genesis:${tenantId}`);
}

function toIso(value: Date | string | number): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(`Invalid audit timestamp: ${String(value)}`);
  }
  return parsed.toISOString();
}

function normalizeData(data: unknown): Record<string, unknown> {
  if (data === null || data === undefined) return {};
  if (typeof data === "string") {
    try {
      const parsed = JSON.parse(data);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return {};
}

function buildCore(input: {
  tenantId: string;
  seq: number;
  ts: string;
  actorType: AuditActorType;
  actorId: string | null;
  eventType: string;
  action: string | null;
  amount: number | null;
  decision: string | null;
  requestId: string | null;
  agentId: string | null;
  mandateId: string | null;
  summary: string;
  data: Record<string, unknown>;
  prevHash: string;
}): AuditCore {
  return {
    tenantId: input.tenantId,
    seq: input.seq,
    ts: input.ts,
    actorType: input.actorType,
    actorId: input.actorId,
    eventType: input.eventType,
    action: input.action,
    amount: input.amount,
    decision: input.decision,
    requestId: input.requestId,
    agentId: input.agentId,
    mandateId: input.mandateId,
    summary: input.summary,
    data: input.data,
    prevHash: input.prevHash,
  };
}

function normalizeCheckpoint(value: unknown): CheckpointSignature | null {
  if (value === null || value === undefined) return null;
  const parsed = parseJson<CheckpointSignature | null>(value);
  if (!parsed || typeof parsed !== "object") return null;
  return {
    seq: Number(parsed.seq),
    entryHash: parsed.entryHash,
    signature: parsed.signature,
    publicKeyFingerprint: parsed.publicKeyFingerprint,
    signedAt: parsed.signedAt,
  };
}

function mapRow(row: AuditRawRow): AuditEventRow {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    seq: Number(row.seq),
    ts: toIso(row.ts),
    actor_type: row.actor_type,
    actor_id: row.actor_id,
    event_type: row.event_type,
    action: row.action,
    amount: row.amount === null ? null : Number(row.amount),
    decision: row.decision,
    request_id: row.request_id,
    agent_id: row.agent_id,
    mandate_id: row.mandate_id,
    summary: row.summary,
    data: normalizeData(row.data),
    prev_hash: row.prev_hash,
    entry_hash: row.entry_hash,
    sha3_hash: row.sha3_hash,
    checkpoint_signature: normalizeCheckpoint(row.checkpoint_signature),
    created_at: toIso(row.created_at),
  };
}

async function signCheckpoint(
  tx: DbExecutor,
  tenantId: string,
  seq: number,
  entryHash: string,
): Promise<CheckpointSignature> {
  const material = await getTenantKeyMaterial(tenantId, tx);
  const signedAt = new Date().toISOString();
  const payload = { tenantId, seq, entryHash, signedAt };
  const signature = signHybrid(payload, material.privateKeys);
  const checkpoint: CheckpointSignature = {
    seq,
    entryHash,
    signature,
    publicKeyFingerprint: publicKeyFingerprint(material.publicKeys),
    signedAt,
  };
  await tx.query(
    `UPDATE audit_events
     SET checkpoint_signature = $1::jsonb
     WHERE tenant_id = $2 AND seq = $3`,
    [json(checkpoint), tenantId, seq],
  );
  return checkpoint;
}

export async function appendAuditEvent(
  tx: DbExecutor,
  tenantId: string,
  event: AuditEventInput,
): Promise<AuditEventRow> {
  const last = await tx.one<{ seq: number | string; entry_hash: string }>(
    `SELECT seq, entry_hash FROM audit_events
     WHERE tenant_id = $1
     ORDER BY seq DESC
     LIMIT 1
     FOR UPDATE`,
    [tenantId],
  );

  const seq = last ? Number(last.seq) + 1 : 1;
  const prevHash = last ? last.entry_hash : genesisHash(tenantId);
  const ts = toIso(event.ts ?? new Date());
  const data = event.data ?? {};
  const core = buildCore({
    tenantId,
    seq,
    ts,
    actorType: event.actorType,
    actorId: event.actorId ?? null,
    eventType: event.eventType,
    action: event.action ?? null,
    amount: event.amount === undefined || event.amount === null
      ? null
      : Number(event.amount),
    decision: event.decision ?? null,
    requestId: event.requestId ?? null,
    agentId: event.agentId ?? null,
    mandateId: event.mandateId ?? null,
    summary: event.summary,
    data,
    prevHash,
  });

  const entryHash = sha256Hex(core);
  const sha3Hash = sha3_256Hex(core);
  const id = randomId("evt");

  await tx.query(
    `INSERT INTO audit_events (
       id, tenant_id, seq, ts, actor_type, actor_id, event_type, action,
       amount, decision, request_id, agent_id, mandate_id, summary, data,
       prev_hash, entry_hash, sha3_hash, checkpoint_signature, created_at
     ) VALUES (
       $1, $2, $3, $4::timestamptz, $5, $6, $7, $8,
       $9, $10, $11, $12, $13, $14, $15::jsonb,
       $16, $17, $18, NULL, $4::timestamptz
     )`,
    [
      id,
      tenantId,
      seq,
      ts,
      core.actorType,
      core.actorId,
      core.eventType,
      core.action,
      core.amount,
      core.decision,
      core.requestId,
      core.agentId,
      core.mandateId,
      core.summary,
      json(data),
      prevHash,
      entryHash,
      sha3Hash,
    ],
  );

  let checkpoint: CheckpointSignature | null = null;
  if (seq % CHECKPOINT_EVERY === 0) {
    checkpoint = await signCheckpoint(tx, tenantId, seq, entryHash);
  }

  return {
    id,
    tenant_id: tenantId,
    seq,
    ts,
    actor_type: core.actorType,
    actor_id: core.actorId,
    event_type: core.eventType,
    action: core.action,
    amount: core.amount,
    decision: core.decision,
    request_id: core.requestId,
    agent_id: core.agentId,
    mandate_id: core.mandateId,
    summary: core.summary,
    data,
    prev_hash: prevHash,
    entry_hash: entryHash,
    sha3_hash: sha3Hash,
    checkpoint_signature: checkpoint,
    created_at: ts,
  };
}

export async function recordAuditEvent(
  tenantId: string,
  event: AuditEventInput,
): Promise<AuditEventRow> {
  return tx((t) => appendAuditEvent(t, tenantId, event));
}

export async function writeAuditCheckpoint(
  tx: DbExecutor,
  tenantId: string,
): Promise<CheckpointSignature | null> {
  const last = await tx.one<{
    seq: number | string;
    entry_hash: string;
    checkpoint_signature: unknown;
  }>(
    `SELECT seq, entry_hash, checkpoint_signature
     FROM audit_events
     WHERE tenant_id = $1
     ORDER BY seq DESC
     LIMIT 1
     FOR UPDATE`,
    [tenantId],
  );
  if (!last) return null;
  const existing = normalizeCheckpoint(last.checkpoint_signature);
  if (existing) return existing;
  return signCheckpoint(tx, tenantId, Number(last.seq), last.entry_hash);
}

export async function verifyAuditChain(
  tenantId: string,
  options: { tx?: DbExecutor } = {},
): Promise<AuditVerificationResult> {
  const db = options.tx ?? (await getDb());
  const publicKeys = await getTenantPublicKeys(tenantId, db);
  const expectedFingerprint = publicKeyFingerprint(publicKeys);
  const result = await db.query<AuditRawRow>(
    `SELECT * FROM audit_events WHERE tenant_id = $1 ORDER BY seq ASC`,
    [tenantId],
  );

  const errors: string[] = [];
  let expectedSeq = 1;
  let expectedPrev = genesisHash(tenantId);
  let checkpoints = 0;

  for (const raw of result.rows) {
    const row = mapRow(raw);
    if (row.seq !== expectedSeq) {
      errors.push(
        `seq mismatch: expected ${expectedSeq}, found ${row.seq} (event ${row.id})`,
      );
    }

    if (row.prev_hash !== expectedPrev) {
      errors.push(
        `prev_hash mismatch at seq ${row.seq}: expected ${expectedPrev}, found ${row.prev_hash}`,
      );
    }

    const core = buildCore({
      tenantId,
      seq: row.seq,
      ts: row.ts,
      actorType: row.actor_type,
      actorId: row.actor_id,
      eventType: row.event_type,
      action: row.action,
      amount: row.amount,
      decision: row.decision,
      requestId: row.request_id,
      agentId: row.agent_id,
      mandateId: row.mandate_id,
      summary: row.summary,
      data: row.data,
      prevHash: row.prev_hash,
    });
    const computedEntry = sha256Hex(core);
    const computedSha3 = sha3_256Hex(core);
    if (computedEntry !== row.entry_hash) {
      errors.push(
        `entry_hash mismatch at seq ${row.seq}: expected ${computedEntry}, found ${row.entry_hash}`,
      );
    }
    if (computedSha3 !== row.sha3_hash) {
      errors.push(
        `sha3_hash mismatch at seq ${row.seq}: expected ${computedSha3}, found ${row.sha3_hash ?? "null"}`,
      );
    }

    const checkpoint = row.checkpoint_signature;
    if (checkpoint) {
      if (checkpoint.seq !== row.seq) {
        errors.push(
          `checkpoint seq mismatch at seq ${row.seq}: found ${checkpoint.seq}`,
        );
      }
      if (checkpoint.entryHash !== row.entry_hash) {
        errors.push(`checkpoint entryHash mismatch at seq ${row.seq}`);
      }
      if (checkpoint.publicKeyFingerprint !== expectedFingerprint) {
        errors.push(`checkpoint key fingerprint mismatch at seq ${row.seq}`);
      }
      const payload = {
        tenantId,
        seq: checkpoint.seq,
        entryHash: checkpoint.entryHash,
        signedAt: checkpoint.signedAt,
      };
      if (!verifyHybrid(payload, checkpoint.signature, publicKeys)) {
        errors.push(`checkpoint signature invalid at seq ${row.seq}`);
      } else if (
        checkpoint.seq === row.seq &&
        checkpoint.entryHash === row.entry_hash &&
        checkpoint.publicKeyFingerprint === expectedFingerprint
      ) {
        checkpoints += 1;
      }
    } else if (row.seq % CHECKPOINT_EVERY === 0) {
      errors.push(`missing checkpoint signature at seq ${row.seq}`);
    }

    expectedPrev = row.entry_hash;
    expectedSeq = row.seq + 1;
  }

  return {
    ok: errors.length === 0,
    entries: result.rows.length,
    checkpoints,
    errors,
  };
}

export type ListAuditOptions = {
  limit?: number;
  beforeSeq?: number;
  eventType?: string;
};

export type ListAuditResult = {
  events: AuditEventRow[];
  hasMore: boolean;
  nextBeforeSeq: number | null;
};

export async function listAuditEvents(
  tenantId: string,
  options: ListAuditOptions = {},
): Promise<ListAuditResult> {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 500);
  const db = await getDb();
  const conditions = ["tenant_id = $1"];
  const params: unknown[] = [tenantId];

  if (options.beforeSeq !== undefined) {
    params.push(options.beforeSeq);
    conditions.push(`seq < $${params.length}`);
  }
  if (options.eventType) {
    params.push(options.eventType);
    conditions.push(`event_type = $${params.length}`);
  }

  params.push(limit + 1);
  const result = await db.query<AuditRawRow>(
    `SELECT * FROM audit_events
     WHERE ${conditions.join(" AND ")}
     ORDER BY seq DESC
     LIMIT $${params.length}`,
    params,
  );
  const hasMore = result.rows.length > limit;
  const rows = result.rows.slice(0, limit).map(mapRow);
  return {
    events: rows,
    hasMore,
    nextBeforeSeq:
      hasMore && rows.length > 0 ? rows[rows.length - 1].seq : null,
  };
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text =
    typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export async function exportAudit(
  tenantId: string,
  format: "json" | "csv" = "json",
): Promise<string> {
  const db = await getDb();
  const tenant = await db.one<{ id: string; slug: string; name: string }>(
    `SELECT id, slug, name FROM tenants WHERE id = $1`,
    [tenantId],
  );
  if (!tenant) {
    throw new Error(`Tenant not found: ${tenantId}`);
  }
  const result = await db.query<AuditRawRow>(
    `SELECT * FROM audit_events WHERE tenant_id = $1 ORDER BY seq ASC`,
    [tenantId],
  );
  const events = result.rows.map(mapRow);
  const generatedAt = new Date().toISOString();
  const metadata = {
    generatedAt,
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    frameworks: [...AUDIT_FRAMEWORKS],
    note: AUDIT_EXPORT_NOTE,
  };

  if (format === "csv") {
    const header = [
      "id",
      "tenant_id",
      "seq",
      "ts",
      "actor_type",
      "actor_id",
      "event_type",
      "action",
      "amount",
      "decision",
      "request_id",
      "agent_id",
      "mandate_id",
      "summary",
      "data",
      "prev_hash",
      "entry_hash",
      "sha3_hash",
      "checkpoint_signature",
    ];
    const lines = [
      `# generatedAt,${csvEscape(metadata.generatedAt)}`,
      `# tenant,${csvEscape(JSON.stringify(metadata.tenant))}`,
      `# frameworks,${csvEscape(metadata.frameworks.join("; "))}`,
      `# note,${csvEscape(metadata.note)}`,
      header.join(","),
    ];
    for (const event of events) {
      lines.push(
        [
          event.id,
          event.tenant_id,
          event.seq,
          event.ts,
          event.actor_type,
          event.actor_id,
          event.event_type,
          event.action,
          event.amount,
          event.decision,
          event.request_id,
          event.agent_id,
          event.mandate_id,
          event.summary,
          event.data,
          event.prev_hash,
          event.entry_hash,
          event.sha3_hash,
          event.checkpoint_signature,
        ]
          .map(csvEscape)
          .join(","),
      );
    }
    return `${lines.join("\n")}\n`;
  }

  return JSON.stringify(
    {
      ...metadata,
      events,
    },
    null,
    2,
  );
}
