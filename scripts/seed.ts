import { closeDb, migrate } from "../src/lib/db.js";
import { getRuntimeMode } from "../src/lib/config.js";
import { ensureSeeded } from "../src/lib/seed.js";

async function main() {
  await migrate();
  const summary = await ensureSeeded();
  console.log(
    JSON.stringify(
      {
        seeded: summary.seeded,
        mode: getRuntimeMode(),
        tenantId: summary.tenant.id,
        tenantSlug: summary.tenant.slug,
        agents: summary.agents.map((agent) => ({
          id: agent.id,
          name: agent.name,
          kind: agent.kind,
          status: agent.status,
          keyPrefix: agent.api_key_prefix,
          keyLast4: agent.api_key_last4,
          keyExpiresAt: agent.api_key_expires_at,
        })),
        mandates: summary.mandates.length,
        pendingApprovals: summary.pendingApprovals.length,
        auditEvents: summary.auditEventCount,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(
      "Seed failed:",
      error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb().catch(() => undefined);
  });
