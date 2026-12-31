import { createHmac, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import path from "node:path";
import { getDb, json, parseJson, type DbExecutor } from "./db.js";
import {
  decryptSecret,
  encryptSecret,
  generateHybridKeyPair,
  generateMasterKey,
  parseMasterKey,
  randomHex,
  randomId,
  type HybridKeyPair,
  type HybridPrivateKey,
  type HybridPublicKey,
  type SecretEnvelope,
} from "./crypto.js";
import { sha256Hex } from "./canonical.js";
import { ConfigError, isStrictProduction } from "./config.js";

export const OWNER_TENANT_SLUG = "owner";
export const OWNER_COOKIE = "ag_owner";
export const SANDBOX_COOKIE = "ag_sandbox";
export const OWNER_SESSION_TTL_SECONDS = 24 * 60 * 60;
export const SANDBOX_TTL_SECONDS = 7 * 24 * 60 * 60;
export const OWNER_SESSION_ROLE = "owner" as const;

export type TenantKind = "owner" | "sandbox";

export type Tenant = {
  id: string;
  slug: string;
  name: string;
  kind: TenantKind;
  status: "active" | "suspended";
  created_at: string;
  updated_at: string;
};

export type TenantKeyMaterial = {
  tenantId: string;
  publicKeys: HybridPublicKey;
  privateKeys: HybridPrivateKey;
  ownerSessionSecret: string;
};

export type OwnerSessionPayload = {
  tenantId: string;
  role: typeof OWNER_SESSION_ROLE;
  exp: number;
};

export type EnsureTenantInput = {
  slug: string;
  name?: string;
  kind?: TenantKind;
};

type TenantRow = {
  id: string;
  slug: string;
  name: string;
  kind: TenantKind;
  status: "active" | "suspended";
  created_at: Date | string;
  updated_at: Date | string;
};

type TenantSecretRow = {
  tenant_id: string;
  signing_public_keys: unknown;
  signing_private_enc: unknown;
  owner_session_secret_enc: unknown;
};

let masterKeyCache: { signature: string; key: Buffer } | null = null;

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function authKeySignature(): string {
  return [
    process.env.AGENTGUARD_MASTER_KEY ?? "",
    process.env.AGENTGUARD_TEST ?? "",
    process.env.NODE_ENV ?? "",
    process.env.DATABASE_URL ?? "",
    process.env.AGENTGUARD_STRICT_ENV ?? "",
    process.env.AGENTGUARD_ALLOW_LOCAL_DEMO ?? "",
  ].join("|");
}

function localMasterKeyPath(): string {
  const dir = process.env.AGENTGUARD_PGLITE_DIR?.trim() || ".pglite";
  return path.join(dir, "master.key");
}

function loadOrCreateLocalMasterKey(): Buffer {
  const keyPath = localMasterKeyPath();
  if (existsSync(keyPath)) {
    const existing = readFileSync(keyPath, "utf8").trim();
    try {
      return Buffer.from(parseMasterKey(existing));
    } catch (error) {
      throw new Error(
        `Invalid local master key at ${keyPath}: ${(error as Error).message}`,
      );
    }
  }

  const dir = path.dirname(keyPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const generated = generateMasterKey();
  writeFileSync(keyPath, `${generated}\n`, { mode: 0o600 });
  try {
    chmodSync(keyPath, 0o600);
  } catch {
    // Best-effort permission tightening on platforms that support it.
  }
  return Buffer.from(parseMasterKey(generated));
}

export function getMasterKey(): Buffer {
  const signature = authKeySignature();
  if (masterKeyCache && masterKeyCache.signature === signature) {
    return Buffer.from(masterKeyCache.key);
  }

  const configured = process.env.AGENTGUARD_MASTER_KEY?.trim();
  let key: Buffer;

  if (configured) {
    try {
      key = Buffer.from(parseMasterKey(configured));
    } catch (error) {
      const reason = (error as Error).message;
      throw new ConfigError(
        `AGENTGUARD_MASTER_KEY is not a valid base64-encoded 32-byte key: ${reason}`,
        ["AGENTGUARD_MASTER_KEY"],
      );
    }
  } else if (isStrictProduction()) {
    throw new ConfigError(
      "AGENTGUARD_MASTER_KEY is required in production mode (base64-encoded 32-byte key)",
      ["AGENTGUARD_MASTER_KEY"],
    );
  } else if (process.env.AGENTGUARD_TEST === "1") {
    key = Buffer.from(sha256Hex("agentguard:test-master-key:v1"), "hex");
  } else {
    key = loadOrCreateLocalMasterKey();
  }

  masterKeyCache = { signature, key };
  return Buffer.from(key);
}

export function clearTenantCaches(): void {
  masterKeyCache = null;
}

export function publicKeyFingerprint(publicKeys: HybridPublicKey): string {
  return sha256Hex(publicKeys);
}

export function generateTenantKeys(tenantId?: string): TenantKeyMaterial {
  const pair: HybridKeyPair = generateHybridKeyPair();
  return {
    tenantId: tenantId ?? "",
    publicKeys: pair.publicKeys,
    privateKeys: pair.privateKeys,
    ownerSessionSecret: randomHex(32),
  };
}

export async function storeTenantSecrets(
  tx: DbExecutor,
  tenantId: string,
  material: TenantKeyMaterial,
): Promise<void> {
  const masterKey = getMasterKey();
  const privateEnvelope = encryptSecret(
    JSON.stringify(material.privateKeys),
    masterKey,
  );
  const sessionEnvelope = encryptSecret(
    material.ownerSessionSecret,
    masterKey,
  );

  await tx.query(
    `INSERT INTO tenant_secrets (
       tenant_id, signing_public_keys, signing_private_enc,
       owner_session_secret_enc, created_at, rotated_at
     ) VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, NOW(), NOW())
     ON CONFLICT (tenant_id) DO UPDATE SET
       signing_public_keys = EXCLUDED.signing_public_keys,
       signing_private_enc = EXCLUDED.signing_private_enc,
       owner_session_secret_enc = EXCLUDED.owner_session_secret_enc,
       rotated_at = NOW()`,
    [
      tenantId,
      json(material.publicKeys),
      json(privateEnvelope),
      json(sessionEnvelope),
    ],
  );
}

export async function getTenantKeyMaterial(
  tenantId: string,
  executor?: DbExecutor,
): Promise<TenantKeyMaterial> {
  const db = executor ?? (await getDb());
  const row = await db.one<TenantSecretRow>(
    `SELECT tenant_id, signing_public_keys, signing_private_enc,
            owner_session_secret_enc
     FROM tenant_secrets WHERE tenant_id = $1`,
    [tenantId],
  );
  if (!row) {
    throw new Error(`Tenant secrets not found for tenant ${tenantId}`);
  }

  const masterKey = getMasterKey();
  const publicKeys = parseJson<HybridPublicKey>(row.signing_public_keys);
  const privateEnvelope = parseJson<SecretEnvelope>(row.signing_private_enc);
  const sessionEnvelope = parseJson<SecretEnvelope>(
    row.owner_session_secret_enc,
  );
  let privateKeys: HybridPrivateKey;
  let ownerSessionSecret: string;
  try {
    privateKeys = JSON.parse(
      decryptSecret(privateEnvelope, masterKey),
    ) as HybridPrivateKey;
    ownerSessionSecret = decryptSecret(sessionEnvelope, masterKey);
  } catch {
    throw new ConfigError(
      "Unable to decrypt tenant secrets. Verify AGENTGUARD_MASTER_KEY matches the key used to initialize this database.",
      ["AGENTGUARD_MASTER_KEY"],
    );
  }

  return {
    tenantId,
    publicKeys,
    privateKeys,
    ownerSessionSecret,
  };
}

export async function getTenantPublicKeys(
  tenantId: string,
  executor?: DbExecutor,
): Promise<HybridPublicKey> {
  const db = executor ?? (await getDb());
  const row = await db.one<{ signing_public_keys: unknown }>(
    `SELECT signing_public_keys FROM tenant_secrets WHERE tenant_id = $1`,
    [tenantId],
  );
  if (!row) {
    throw new Error(`Tenant secrets not found for tenant ${tenantId}`);
  }
  return parseJson<HybridPublicKey>(row.signing_public_keys);
}

function normalizeTenant(row: TenantRow): Tenant {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    status: row.status,
    created_at: iso(row.created_at) ?? new Date(0).toISOString(),
    updated_at: iso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

export async function getTenantById(tenantId: string): Promise<Tenant | null> {
  const db = await getDb();
  const row = await db.one<TenantRow>(`SELECT * FROM tenants WHERE id = $1`, [
    tenantId,
  ]);
  return row ? normalizeTenant(row) : null;
}

export async function getTenantBySlug(slug: string): Promise<Tenant | null> {
  const db = await getDb();
  const row = await db.one<TenantRow>(`SELECT * FROM tenants WHERE slug = $1`, [
    slug,
  ]);
  return row ? normalizeTenant(row) : null;
}

export async function ensureTenant(
  input: EnsureTenantInput,
): Promise<Tenant> {
  const kind: TenantKind = input.kind ?? "owner";
  const name =
    input.name ?? (kind === "owner" ? "BFSI Workspace" : `Sandbox ${input.slug}`);
  const db = await getDb();

  return db.transaction(async (tx) => {
    let tenant = await tx.one<TenantRow>(
      `SELECT * FROM tenants WHERE slug = $1`,
      [input.slug],
    );

    if (!tenant) {
      const id = randomId(kind === "owner" ? "ten" : "sbx");
      await tx.query(
        `INSERT INTO tenants (id, slug, name, kind, status)
         VALUES ($1, $2, $3, $4, 'active')
         ON CONFLICT (slug) DO NOTHING`,
        [id, input.slug, name, kind],
      );
      tenant = await tx.one<TenantRow>(
        `SELECT * FROM tenants WHERE slug = $1`,
        [input.slug],
      );
    }

    if (!tenant) {
      throw new Error(`Unable to create or load tenant ${input.slug}`);
    }

    const secrets = await tx.one<{ tenant_id: string }>(
      `SELECT tenant_id FROM tenant_secrets WHERE tenant_id = $1`,
      [tenant.id],
    );
    if (!secrets) {
      const material = generateTenantKeys(tenant.id);
      await storeTenantSecrets(tx, tenant.id, material);
    }

    return normalizeTenant(tenant);
  });
}

function signSessionPayload(payloadPart: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadPart).digest("base64url");
}

export async function resolveOwnerSecret(tenantId: string): Promise<string> {
  const configured = process.env.AGENTGUARD_OWNER_SECRET?.trim();
  if (configured) return configured;
  if (isStrictProduction()) {
    throw new ConfigError(
      "AGENTGUARD_OWNER_SECRET is required in production mode",
      ["AGENTGUARD_OWNER_SECRET"],
    );
  }
  const material = await getTenantKeyMaterial(tenantId);
  return material.ownerSessionSecret;
}

export async function createOwnerSessionCookie(
  tenantId: string,
  options: { ttlSeconds?: number; now?: Date | number } = {},
): Promise<string> {
  const nowMs =
    options.now instanceof Date
      ? options.now.getTime()
      : typeof options.now === "number"
        ? options.now
        : Date.now();
  const ttl = options.ttlSeconds ?? OWNER_SESSION_TTL_SECONDS;
  const payload: OwnerSessionPayload = {
    tenantId,
    role: OWNER_SESSION_ROLE,
    exp: Math.floor(nowMs / 1000) + Math.max(1, Math.floor(ttl)),
  };
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const secret = await resolveOwnerSecret(tenantId);
  const signature = signSessionPayload(payloadPart, secret);
  return `${payloadPart}.${signature}`;
}

export async function verifyOwnerSession(
  cookieValue: string | null | undefined,
  options: { now?: Date | number } = {},
): Promise<OwnerSessionPayload | null> {
  if (!cookieValue || typeof cookieValue !== "string") return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [payloadPart, signature] = parts;
  if (!payloadPart || !signature) return null;

  let payload: OwnerSessionPayload;
  try {
    const decoded = Buffer.from(payloadPart, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Partial<OwnerSessionPayload>;
    if (
      !parsed ||
      typeof parsed.tenantId !== "string" ||
      parsed.tenantId.length === 0 ||
      parsed.role !== OWNER_SESSION_ROLE ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }
    payload = parsed as OwnerSessionPayload;
  } catch {
    return null;
  }

  let secret: string;
  try {
    secret = await resolveOwnerSecret(payload.tenantId);
  } catch {
    return null;
  }

  const expected = signSessionPayload(payloadPart, secret);
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(signature, "utf8");
  if (expectedBuf.length !== providedBuf.length) return null;
  if (!timingSafeEqual(expectedBuf, providedBuf)) return null;

  const nowMs =
    options.now instanceof Date
      ? options.now.getTime()
      : typeof options.now === "number"
        ? options.now
        : Date.now();
  if (payload.exp * 1000 <= nowMs) return null;
  return payload;
}

export type CookieOptions = {
  maxAge?: number;
  secure?: boolean;
  sameSite?: "Lax" | "Strict" | "None";
};

export function serializeCookie(
  name: string,
  value: string,
  options: CookieOptions = {},
): string {
  const maxAge = options.maxAge ?? OWNER_SESSION_TTL_SECONDS;
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  const sameSite = options.sameSite ?? "Lax";
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${sameSite}`,
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function buildOwnerCookie(
  token: string,
  options: CookieOptions = {},
): string {
  return serializeCookie(OWNER_COOKIE, token, {
    maxAge: options.maxAge ?? OWNER_SESSION_TTL_SECONDS,
    ...options,
  });
}

export function buildSandboxCookie(
  sandboxId: string,
  options: CookieOptions = {},
): string {
  return serializeCookie(SANDBOX_COOKIE, sandboxId, {
    maxAge: options.maxAge ?? SANDBOX_TTL_SECONDS,
    ...options,
  });
}
