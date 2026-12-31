import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  appendAuditEvent,
  CHECKPOINT_EVERY,
  exportAudit,
  listAuditEvents,
  verifyAuditChain,
  writeAuditCheckpoint,
} from "../src/lib/audit.js";
import { migrate, query, resetForTests, tx } from "../src/lib/db.js";
import { ensureTenant } from "../src/lib/tenant.js";
import { json } from "../src/lib/db.js";

process.env.DDASHAGENT_TEST = "1";

beforeEach(async () => {
  await resetForTests();
  await migrate();
});

afterEach(async () => {
  await resetForTests();
});

async function appendSampleEvents(
  tenantId: string,
  count: number,
): Promise<void> {
  await tx(async (t) => {
    for (let i = 1; i <= count; i += 1) {
      await appendAuditEvent(t, tenantId, {
        actorType: i % 3 === 0 ? "owner" : "agent",
        actorId: i % 3 === 0 ? "owner_demo" : "agt_demo",
        eventType: i % 4 === 0 ? "receipt.issued" : "authorization.evaluated",
        action: "payout",
        amount: i * 100,
        decision: i % 2 === 0 ? "ALLOW" : "BLOCK",
        requestId: `req_audit_${String(i).padStart(3, "0")}`,
        agentId: "agt_demo",
        mandateId: "mnd_demo",
        summary: `Audit event ${i}`,
        data: { index: i, nested: { b: 2, a: 1 } },
      });
    }
  });
}

test("audit chain links entries, starts at seq 1 and verifies checkpoints", async () => {
  const tenant = await ensureTenant({
    slug: "audit-chain",
    name: "Audit Chain Tenant",
    kind: "owner",
  });
  await appendSampleEvents(tenant.id, 12);

  const rows = await query<{
    seq: number | string;
    prev_hash: string;
    entry_hash: string;
    sha3_hash: string;
    checkpoint_signature: unknown;
    summary: string;
    data: unknown;
  }>(
    `SELECT seq, prev_hash, entry_hash, sha3_hash, checkpoint_signature, summary, data
     FROM audit_events WHERE tenant_id = $1 ORDER BY seq ASC`,
    [tenant.id],
  );
  assert.equal(rows.rows.length, 12);
  assert.equal(Number(rows.rows[0].seq), 1);
  assert.match(rows.rows[0].entry_hash, /^[0-9a-f]{64}$/);
  assert.match(rows.rows[0].sha3_hash, /^[0-9a-f]{64}$/);

  for (let i = 1; i < rows.rows.length; i += 1) {
    assert.equal(rows.rows[i].prev_hash, rows.rows[i - 1].entry_hash);
  }

  const checkpoints = rows.rows.filter((row) => row.checkpoint_signature);
  assert.equal(checkpoints.length, Math.floor(12 / CHECKPOINT_EVERY));
  for (const row of checkpoints) {
    const cp =
      typeof row.checkpoint_signature === "string"
        ? JSON.parse(row.checkpoint_signature)
        : row.checkpoint_signature;
    assert.equal(Number(row.seq) % CHECKPOINT_EVERY, 0);
    assert.equal(cp.seq, Number(row.seq));
    assert.equal(cp.entryHash, row.entry_hash);
    assert.ok(cp.signature.ed25519);
    assert.ok(cp.signature.mlDsa65);
    assert.ok(cp.publicKeyFingerprint);
    assert.ok(cp.signedAt);
  }

  const verification = await verifyAuditChain(tenant.id);
  assert.equal(verification.ok, true);
  assert.equal(verification.entries, 12);
  assert.equal(verification.checkpoints, 2);
  assert.deepEqual(verification.errors, []);

  await query(
    `UPDATE audit_events SET summary = 'tampered summary'
     WHERE tenant_id = $1 AND seq = 3`,
    [tenant.id],
  );
  const tampered = await verifyAuditChain(tenant.id);
  assert.equal(tampered.ok, false);
  assert.ok(tampered.errors.some((error) => error.includes("seq 3")));
});

test("explicit checkpoint signs latest entry and detects checkpoint tampering", async () => {
  const tenant = await ensureTenant({
    slug: "audit-checkpoint",
    name: "Audit Checkpoint Tenant",
    kind: "owner",
  });
  await appendSampleEvents(tenant.id, 3);

  const before = await verifyAuditChain(tenant.id);
  assert.equal(before.ok, true);
  assert.equal(before.checkpoints, 0);

  const checkpoint = await tx(async (t) =>
    writeAuditCheckpoint(t, tenant.id),
  );
  assert.ok(checkpoint);
  assert.equal(checkpoint.seq, 3);

  const after = await verifyAuditChain(tenant.id);
  assert.equal(after.ok, true);
  assert.equal(after.entries, 3);
  assert.equal(after.checkpoints, 1);

  const tamperedCheckpoint = {
    ...checkpoint,
    signature: {
      ...checkpoint.signature,
      ed25519: `${checkpoint.signature.ed25519.slice(0, -4)}AAAA`,
    },
  };
  await query(
    `UPDATE audit_events SET checkpoint_signature = $3::jsonb
     WHERE tenant_id = $1 AND seq = $2`,
    [tenant.id, 3, json(tamperedCheckpoint)],
  );
  const tampered = await verifyAuditChain(tenant.id);
  assert.equal(tampered.ok, false);
  assert.ok(
    tampered.errors.some((error) => error.includes("checkpoint signature")),
  );
});

test("audit listing paginates newest-first and export includes frameworks metadata", async () => {
  const tenant = await ensureTenant({
    slug: "audit-export",
    name: "Audit Export Tenant",
    kind: "owner",
  });
  await appendSampleEvents(tenant.id, 7);

  const page1 = await listAuditEvents(tenant.id, { limit: 3 });
  assert.deepEqual(
    page1.events.map((event) => event.seq),
    [7, 6, 5],
  );
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextBeforeSeq, 5);

  const page2 = await listAuditEvents(tenant.id, {
    limit: 3,
    beforeSeq: page1.nextBeforeSeq ?? undefined,
  });
  assert.deepEqual(
    page2.events.map((event) => event.seq),
    [4, 3, 2],
  );
  assert.equal(page2.hasMore, true);
  assert.equal(page2.nextBeforeSeq, 2);

  const page3 = await listAuditEvents(tenant.id, {
    limit: 3,
    beforeSeq: page2.nextBeforeSeq ?? undefined,
  });
  assert.deepEqual(
    page3.events.map((event) => event.seq),
    [1],
  );
  assert.equal(page3.hasMore, false);
  assert.equal(page3.nextBeforeSeq, null);

  const receipts = await listAuditEvents(tenant.id, {
    limit: 10,
    eventType: "receipt.issued",
  });
  assert.deepEqual(
    receipts.events.map((event) => event.seq),
    [4],
  );

  const jsonExport = await exportAudit(tenant.id, "json");
  const parsed = JSON.parse(jsonExport) as {
    generatedAt: string;
    tenant: { id: string; slug: string; name: string };
    frameworks: string[];
    note: string;
    events: unknown[];
  };
  assert.ok(parsed.generatedAt);
  assert.equal(parsed.tenant.id, tenant.id);
  assert.equal(parsed.tenant.slug, "audit-export");
  assert.deepEqual(parsed.frameworks, [
    "RBI/2026-27/327",
    "MeitY Dec 2026 Consultation",
  ]);
  assert.match(parsed.note, /does not constitute/i);
  assert.equal(parsed.events.length, 7);

  const csvExport = await exportAudit(tenant.id, "csv");
  assert.ok(csvExport.includes("generatedAt"));
  assert.ok(csvExport.includes("RBI/2026-27/327"));
  assert.ok(csvExport.includes("MeitY Dec 2026 Consultation"));
  assert.ok(csvExport.includes("tenant"));
  assert.ok(csvExport.includes("entry_hash"));
  assert.ok(csvExport.includes("Audit event 7"));
  assert.equal(csvExport.trim().split("\n").length, 5 + 7);
});
