import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { SCHEMA_SQL } from "../src/lib/schema.js";
import {
  getDb,
  isPg,
  json,
  migrate,
  one,
  parseJson,
  query,
  resetForTests,
  tx,
} from "../src/lib/db.js";

process.env.DDASHAGENT_TEST = "1";

async function insertTenant(id: string, slug: string): Promise<void> {
  await query(
    `INSERT INTO tenants (id, slug, name, kind) VALUES ($1, $2, $3, 'owner')`,
    [id, slug, `Tenant ${slug}`],
  );
}

async function insertAgent(
  id: string,
  tenantId: string,
  keyHash: string,
): Promise<void> {
  await query(
    `INSERT INTO agents (id, tenant_id, name, kind, api_key_hash, api_key_prefix, api_key_last4)
     VALUES ($1, $2, $3, 'payouts', $4, 'ag_live_abcd', '1234')`,
    [id, tenantId, "Payouts Agent", keyHash],
  );
}

beforeEach(async () => {
  await resetForTests();
  await migrate();
});

afterEach(async () => {
  await resetForTests();
});

test("migration SQL matches migrations/001_init.sql and is idempotent", async () => {
  const migrationSql = readFileSync(
    path.join(process.cwd(), "migrations", "001_init.sql"),
    "utf8",
  );
  assert.equal(migrationSql, SCHEMA_SQL);

  await migrate();
  await migrate();

  const tables = await query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
  );
  const names = tables.rows.map((row) => row.table_name);
  for (const expected of [
    "tenants",
    "tenant_secrets",
    "agents",
    "mandates",
    "authorizations",
    "approvals",
    "audit_events",
    "receipts",
    "nonces",
    "kill_switches",
    "daily_velocity",
  ]) {
    assert.ok(names.includes(expected), `missing table ${expected}`);
  }
  const migrations = await query<{ version: string }>(
    `SELECT version FROM schema_migrations ORDER BY version ASC`,
  );
  assert.deepEqual(
    migrations.rows.map((row) => row.version),
    ["001_init"],
  );

  assert.equal(isPg(), false);
  const db = await getDb();
  assert.equal(db.kind, "pglite");
});

test("insert, select, one and JSONB round-trip tenant, agent and mandate", async () => {
  await insertTenant("t1", "demo");
  await insertAgent("a1", "t1", "hash-a1");

  const allowedActions = ["issue_refund", "payout"];
  const allowedRails = ["upi", "neft"];
  await query(
    `INSERT INTO mandates (
       id, tenant_id, agent_id, name, allowed_actions, allowed_rails,
       per_txn_cap, daily_cap, monthly_cap, approval_threshold,
       require_human_actions, risk_tier, signature, payload_hash
     ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb,$14)`,
    [
      "m1",
      "t1",
      "a1",
      "Payouts Mandate",
      json(allowedActions),
      json(allowedRails),
      50000,
      200000,
      null,
      10000,
      json(["kyc_override"]),
      "MEDIUM",
      json({ alg: "hybrid-ed25519-ml-dsa-65" }),
      "abc123",
    ],
  );

  const tenant = await one<{ id: string; slug: string; status: string }>(
    `SELECT id, slug, status FROM tenants WHERE id = $1`,
    ["t1"],
  );
  assert.deepEqual(tenant, { id: "t1", slug: "demo", status: "active" });

  const mandate = await one<{
    id: string;
    allowed_actions: unknown;
    allowed_rails: unknown;
    require_human_actions: unknown;
    risk_tier: string;
    signature: unknown;
    version: number;
  }>(
    `SELECT id, allowed_actions, allowed_rails, require_human_actions, risk_tier, signature, version
     FROM mandates WHERE id = $1`,
    ["m1"],
  );
  assert.ok(mandate);
  assert.equal(mandate.id, "m1");
  assert.deepEqual(parseJson<string[]>(mandate.allowed_actions), allowedActions);
  assert.deepEqual(parseJson<string[]>(mandate.allowed_rails), allowedRails);
  assert.deepEqual(parseJson<string[]>(mandate.require_human_actions), [
    "kyc_override",
  ]);
  assert.deepEqual(parseJson<{ alg: string }>(mandate.signature), {
    alg: "hybrid-ed25519-ml-dsa-65",
  });
  assert.equal(mandate.risk_tier, "MEDIUM");
  assert.equal(Number(mandate.version), 1);

  assert.equal(
    await one(`SELECT * FROM tenants WHERE id = $1`, ["missing"]),
    null,
  );

  const result = await query(`SELECT COUNT(*)::int AS count FROM agents`);
  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].count, 1);
});

test("unique constraints reject duplicate tenant slugs and agent API key hashes", async () => {
  await insertTenant("t1", "demo");
  await assert.rejects(() => insertTenant("t2", "demo"));
  await insertTenant("t3", "other");

  await insertAgent("a1", "t1", "same-hash");
  await assert.rejects(() => insertAgent("a2", "t1", "same-hash"));
});

test("transactions commit on success and roll back on error", async () => {
  await insertTenant("t1", "demo");

  const returned = await tx(async (transaction) => {
    await transaction.query(
      `INSERT INTO agents (id, tenant_id, name, kind, api_key_hash, api_key_prefix, api_key_last4)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      ["a1", "t1", "Agent One", "payouts", "hash-1", "ag_live_aaaa", "1111"],
    );
    const row = await transaction.one<{ id: string }>(
      `SELECT id FROM agents WHERE id = $1`,
      ["a1"],
    );
    return row?.id ?? null;
  });
  assert.equal(returned, "a1");
  assert.ok(await one(`SELECT id FROM agents WHERE id = $1`, ["a1"]));

  await assert.rejects(
    tx(async (transaction) => {
      await transaction.query(
        `INSERT INTO agents (id, tenant_id, name, kind, api_key_hash, api_key_prefix, api_key_last4)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        ["a2", "t1", "Agent Two", "payouts", "hash-2", "ag_live_bbbb", "2222"],
      );
      throw new Error("forced rollback");
    }),
    /forced rollback/,
  );
  assert.equal(await one(`SELECT id FROM agents WHERE id = $1`, ["a2"]), null);
});

test("authorization replay uniqueness and JSONB default arrays work", async () => {
  await insertTenant("t1", "demo");
  await insertAgent("a1", "t1", "hash-a1");

  const insertAuthorization = (id: string) =>
    query(
      `INSERT INTO authorizations (id, tenant_id, agent_id, request_id, action, amount, decision, reasons)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
      [id, "t1", "a1", "req_12345678", "payout", 500, "ALLOW", json([])],
    );

  await insertAuthorization("auth1");
  await assert.rejects(() => insertAuthorization("auth2"));

  const row = await one<{ reasons: unknown; amount: unknown }>(
    `SELECT reasons, amount FROM authorizations WHERE id = $1`,
    ["auth1"],
  );
  assert.ok(row);
  assert.deepEqual(parseJson<string[]>(row.reasons), []);
  assert.equal(Number(row.amount), 500);
});
