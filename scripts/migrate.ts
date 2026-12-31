import { closeDb, listAppliedMigrations, migrate } from "../src/lib/db.js";
import { getRuntimeMode } from "../src/lib/config.js";

async function main() {
  await migrate();
  const applied = await listAppliedMigrations();
  console.log(
    JSON.stringify(
      {
        migrated: true,
        mode: getRuntimeMode(),
        appliedMigrations: applied,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error(
      "Migration failed:",
      error instanceof Error ? error.message : String(error),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb().catch(() => undefined);
  });
