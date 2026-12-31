import { closeDb, migrate } from "../src/lib/db.js";

async function main() {
  await migrate();
  console.log("AgentGuard database schema is up to date.");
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
