import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[index];
}

async function main() {
  let tempDir: string | null = null;
  if (!process.env.AGENTGUARD_PGLITE_DIR?.trim()) {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "agentguard-bench-"));
    process.env.AGENTGUARD_PGLITE_DIR = tempDir;
  }
  process.env.AGENTGUARD_ALLOW_LOCAL_DEMO = "1";
  delete process.env.AGENTGUARD_TEST;
  delete process.env.AGENTGUARD_STRICT_ENV;

  const { migrate, closeDb } = await import("../src/lib/db.js");
  const { ensureTenant } = await import("../src/lib/tenant.js");
  const { createAgent, createMandate } = await import("../src/lib/registry.js");
  const { authorizeRequest } = await import("../src/lib/runtime.js");

  try {
    await migrate();
    const tenant = await ensureTenant({ slug: "bench", kind: "owner" });
    const { agent } = await createAgent(tenant.id, {
      name: "Benchmark Payout Agent",
      kind: "payouts",
    });
    await createMandate(tenant.id, {
      agent_id: agent.id,
      name: "Benchmark Mandate",
      allowed_actions: ["payout"],
      allowed_rails: [],
      per_txn_cap: 100_000,
      daily_cap: 5_000_000,
      monthly_cap: null,
      approval_threshold: 100_000,
      require_human_actions: [],
      risk_tier: "HIGH",
      status: "active",
    });

    const warmup = 5;
    const iterations = 50;
    for (let i = 0; i < warmup; i += 1) {
      await authorizeRequest({
        tenantId: tenant.id,
        agentId: agent.id,
        requestId: `bench_warmup_${String(i).padStart(3, "0")}`,
        action: "payout",
        amount: 1,
      });
    }

    const samples: number[] = [];
    for (let i = 0; i < iterations; i += 1) {
      const start = performance.now();
      const result = await authorizeRequest({
        tenantId: tenant.id,
        agentId: agent.id,
        requestId: `bench_req_${String(i).padStart(4, "0")}`,
        action: "payout",
        amount: 1,
      });
      const elapsed = performance.now() - start;
      if (result.decision !== "ALLOW") {
        throw new Error(`Benchmark request ${i} was ${result.decision}`);
      }
      samples.push(elapsed);
    }
    samples.sort((a, b) => a - b);
    const total = samples.reduce((sum, value) => sum + value, 0);
    console.log(
      JSON.stringify(
        {
          target: "runtime.authorizeRequest (in-process, file-backed local PGlite)",
          iterations,
          warmup,
          p50_ms: Number(percentile(samples, 50).toFixed(2)),
          p95_ms: Number(percentile(samples, 95).toFixed(2)),
          p99_ms: Number(percentile(samples, 99).toFixed(2)),
          mean_ms: Number((total / samples.length).toFixed(2)),
          max_ms: Number(samples[samples.length - 1].toFixed(2)),
          note: "Single-machine local PGlite measurement; not an HTTP benchmark and not a production SLA.",
        },
        null,
        2,
      ),
    );
  } finally {
    await closeDb().catch(() => undefined);
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(
    "Benchmark failed:",
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
});
