import { getDb, tx } from "./db.js";

export const NONCE_TTL_SECONDS = 10 * 60;

export type ClaimNonceInput = {
  tenantId: string;
  agentId: string;
  requestId: string;
  ttlSeconds?: number;
  now?: Date | string | number;
};

export type ClaimNonceResult = {
  claimed: boolean;
};

function resolveNow(value: Date | string | number | undefined): Date {
  if (value === undefined) return new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`Invalid nonce timestamp: ${String(value)}`);
  }
  return date;
}

export async function claimNonce(
  input: ClaimNonceInput,
): Promise<ClaimNonceResult> {
  const now = resolveNow(input.now);
  const ttl = input.ttlSeconds ?? NONCE_TTL_SECONDS;
  const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();
  const nowIso = now.toISOString();

  return tx(async (t) => {
    await t.query(
      `DELETE FROM nonces WHERE expires_at <= $1::timestamptz`,
      [nowIso],
    );
    const inserted = await t.query<{ request_id: string }>(
      `INSERT INTO nonces (
         tenant_id, agent_id, request_id, used_at, expires_at
       ) VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz)
       ON CONFLICT (tenant_id, agent_id, request_id) DO NOTHING
       RETURNING request_id`,
      [input.tenantId, input.agentId, input.requestId, nowIso, expiresAt],
    );
    return { claimed: inserted.rows.length > 0 };
  });
}

export async function cleanupNonces(
  now: Date | string | number = new Date(),
): Promise<number> {
  const date = resolveNow(now);
  const db = await getDb();
  const result = await db.query<{ request_id: string }>(
    `DELETE FROM nonces WHERE expires_at <= $1::timestamptz
     RETURNING request_id`,
    [date.toISOString()],
  );
  return result.rowCount;
}
