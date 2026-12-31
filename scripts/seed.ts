import { closeDb } from "../src/lib/db.js";
import { ensureSeeded } from "../src/lib/seed.js";

async function main() {
  const summary = await ensureSeeded();
  console.log(
    JSON.stringify(
      {
        seeded: summary.seeded,
        tenantId: summary.tenant.id,
        tenantSlug: summary.tenant.slug,
        agents: summary.agents.length,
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
