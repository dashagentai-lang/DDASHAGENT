import { ed25519 } from "@noble/curves/ed25519.js";
import { getDb } from "./db.js";
import {
  base64Decode,
  constantTimeEqual,
  hashApiKey,
  type ApiKeyMaterial,
} from "./crypto.js";
import { canonicalBytes } from "./canonical.js";
import type { Agent, AgentStatus } from "./registry.js";
import type { Tenant, TenantKind } from "./tenant.js";

export const TIMESTAMP_WINDOW_MS = 120_000;

export type AuthFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
};

export type AuthenticatedAgent = {
  agent: Agent;
  tenant: Tenant;
  apiKeyHash: string;
};

export type AgentAuthResult =
  | ({ ok: true } & AuthenticatedAgent)
  | AuthFailure;

export type AgentRequestAuthResult =
  | { ok: true; auth: AuthenticatedAgent }
  | AuthFailure;

type AgentAuthRow = {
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
  tenant_slug: string;
  tenant_name: string;
  tenant_kind: TenantKind;
  tenant_status: "active" | "suspended";
  tenant_created_at: Date | string;
  tenant_updated_at: Date | string;
};

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function isoRequired(value: Date | string): string {
  return iso(value) ?? new Date(0).toISOString();
}

function mapAgent(row: AgentAuthRow): Agent {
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

function mapTenant(row: AgentAuthRow): Tenant {
  return {
    id: row.tenant_id,
    slug: row.tenant_slug,
    name: row.tenant_name,
    kind: row.tenant_kind,
    status: row.tenant_status,
    created_at: isoRequired(row.tenant_created_at),
    updated_at: isoRequired(row.tenant_updated_at),
  };
}

export async function authenticateAgentKey(
  rawKey: string,
  now: Date = new Date(),
): Promise<AgentAuthResult> {
  if (typeof rawKey !== "string" || rawKey.trim().length === 0) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_API_KEY",
      message: "Invalid API key",
    };
  }

  let keyHash: string;
  try {
    keyHash = hashApiKey(rawKey.trim());
  } catch {
    return {
      ok: false,
      status: 401,
      code: "INVALID_API_KEY",
      message: "Invalid API key",
    };
  }

  const db = await getDb();
  const row = await db.one<AgentAuthRow>(
    `SELECT a.*,
            t.slug AS tenant_slug,
            t.name AS tenant_name,
            t.kind AS tenant_kind,
            t.status AS tenant_status,
            t.created_at AS tenant_created_at,
            t.updated_at AS tenant_updated_at
     FROM agents a
     JOIN tenants t ON t.id = a.tenant_id
     WHERE a.api_key_hash = $1`,
    [keyHash],
  );

  if (!row) {
    return {
      ok: false,
      status: 401,
      code: "INVALID_API_KEY",
      message: "Invalid API key",
    };
  }

  if (row.api_key_expires_at) {
    const expiresMs = new Date(row.api_key_expires_at).getTime();
    if (Number.isFinite(expiresMs) && expiresMs <= now.getTime()) {
      return {
        ok: false,
        status: 401,
        code: "API_KEY_EXPIRED",
        message: "API key has expired",
      };
    }
  }

  if (row.status !== "active") {
    return {
      ok: false,
      status: 403,
      code: "AGENT_INACTIVE",
      message: "Agent is not active",
    };
  }

  if (row.tenant_status !== "active") {
    return {
      ok: false,
      status: 403,
      code: "TENANT_SUSPENDED",
      message: "Tenant is suspended",
    };
  }

  return {
    ok: true,
    agent: mapAgent(row),
    tenant: mapTenant(row),
    apiKeyHash: row.api_key_hash,
  };
}

export function verifyAgentTimestamp(
  raw: string | null | undefined,
  nowMs: number = Date.now(),
): { ok: true; timestamp: number } | AuthFailure {
  const value = raw?.trim();
  if (!value) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_TIMESTAMP",
      message: "x-agent-timestamp header is required",
    };
  }

  let timestamp: number;
  if (/^-?\d+$/.test(value)) {
    timestamp = Number(value);
  } else {
    timestamp = Date.parse(value);
  }

  if (
    !Number.isFinite(timestamp) ||
    Math.abs(nowMs - timestamp) > TIMESTAMP_WINDOW_MS
  ) {
    return {
      ok: false,
      status: 401,
      code: "STALE_TIMESTAMP",
      message: "Agent request timestamp is invalid or outside the allowed window",
    };
  }

  return { ok: true, timestamp };
}

export function isAgentSignatureRequired(
  agent: Pick<Agent, "request_signature_required">,
): boolean {
  return (
    Boolean(agent.request_signature_required) ||
    process.env.DDASHAGENT_REQUIRE_AGENT_SIGNATURES === "1"
  );
}

export function verifyAgentRequestSignature(
  publicKeyBase64: string | null | undefined,
  body: unknown,
  signatureBase64: string | null | undefined,
): boolean {
  if (!publicKeyBase64 || !signatureBase64) return false;
  try {
    const publicKey = base64Decode(publicKeyBase64);
    const signature = base64Decode(signatureBase64.trim());
    if (publicKey.length !== 32 || signature.length !== 64) return false;
    return ed25519.verify(signature, canonicalBytes(body), publicKey);
  } catch {
    return false;
  }
}

export async function authenticateAgentRequest(
  request: Request,
  body: unknown,
  options: { requireTimestamp?: boolean } = {},
): Promise<AgentRequestAuthResult> {
  const rawKey = request.headers.get("x-agent-key");
  if (!rawKey) {
    return {
      ok: false,
      status: 401,
      code: "MISSING_API_KEY",
      message: "x-agent-key header is required",
    };
  }

  const auth = await authenticateAgentKey(rawKey);
  if (!auth.ok) return auth;

  if (options.requireTimestamp !== false) {
    const timestampCheck = verifyAgentTimestamp(
      request.headers.get("x-agent-timestamp"),
    );
    if (!timestampCheck.ok) return timestampCheck;
  }

  if (isAgentSignatureRequired(auth.agent)) {
    if (!auth.agent.request_signing_public_key) {
      return {
        ok: false,
        status: 403,
        code: "SIGNING_KEY_NOT_CONFIGURED",
        message:
          "Agent request signatures are required but no Ed25519 public key is registered for this agent",
      };
    }
    const signature = request.headers.get("x-agent-signature");
    const valid = verifyAgentRequestSignature(
      auth.agent.request_signing_public_key,
      body,
      signature,
    );
    if (!valid) {
      return {
        ok: false,
        status: 401,
        code: "BAD_AGENT_SIGNATURE",
        message: "Agent request signature is missing or invalid",
      };
    }
  }

  return { ok: true, auth };
}

export function verifyGatewayKey(header: string | null): boolean {
  const configured = process.env.DDASHAGENT_GATEWAY_KEY?.trim();
  if (!configured || !header) return false;
  try {
    return constantTimeEqual(header.trim(), configured);
  } catch {
    return false;
  }
}

export type { ApiKeyMaterial };
