import assert from "node:assert/strict";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  ConfigError,
  assertProductionConfig,
  getRuntimeMode,
  isStrictProduction,
  validateProductionConfig,
} from "../src/lib/config.js";
import { generateMasterKey } from "../src/lib/crypto.js";
import { migrate, resetForTests } from "../src/lib/db.js";
import {
  clearTenantCaches,
  ensureTenant,
  getMasterKey,
  getTenantKeyMaterial,
} from "../src/lib/tenant.js";

process.env.AGENTGUARD_TEST = "1";

const ENV_KEYS = [
  "NODE_ENV",
  "DATABASE_URL",
  "AGENTGUARD_MASTER_KEY",
  "AGENTGUARD_OWNER_SECRET",
  "AGENTGUARD_TEST",
  "AGENTGUARD_STRICT_ENV",
  "AGENTGUARD_ALLOW_LOCAL_DEMO",
  "AGENTGUARD_PGLITE_DIR",
  "AGENTGUARD_PRODUCTION_STRICT",
] as const;

type EnvSnapshot = Record<string, string | undefined>;
let snapshot: EnvSnapshot;

beforeEach(() => {
  snapshot = {};
  for (const key of ENV_KEYS) snapshot[key] = process.env[key];
  clearTenantCaches();
});

afterEach(async () => {
  await resetForTests();
  for (const key of ENV_KEYS) {
    if (snapshot[key] === undefined) delete process.env[key];
    else (process.env as Record<string, string>)[key] = snapshot[key] as string;
  }
  clearTenantCaches();
});

function clearConfigEnv(): void {
  delete process.env.DATABASE_URL;
  delete process.env.AGENTGUARD_MASTER_KEY;
  delete process.env.AGENTGUARD_OWNER_SECRET;
  delete process.env.AGENTGUARD_TEST;
  delete process.env.AGENTGUARD_STRICT_ENV;
  delete process.env.AGENTGUARD_ALLOW_LOCAL_DEMO;
  delete process.env.AGENTGUARD_PRODUCTION_STRICT;
  Object.assign(process.env, { NODE_ENV: "development" });
}

test("strict mode definition covers explicit flag, production and DATABASE_URL", () => {
  clearConfigEnv();
  assert.equal(isStrictProduction(), false);

  process.env.AGENTGUARD_STRICT_ENV = "1";
  assert.equal(isStrictProduction(), true);
  assert.equal(getRuntimeMode(), "production");

  delete process.env.AGENTGUARD_STRICT_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  assert.equal(isStrictProduction(), true);

  process.env.AGENTGUARD_TEST = "1";
  assert.equal(isStrictProduction(), false);
  delete process.env.AGENTGUARD_TEST;

  process.env.AGENTGUARD_ALLOW_LOCAL_DEMO = "1";
  assert.equal(isStrictProduction(), false);
  assert.equal(getRuntimeMode(), "local-demo");
  delete process.env.AGENTGUARD_ALLOW_LOCAL_DEMO;

  process.env.AGENTGUARD_STRICT_ENV = "1";
  assert.equal(isStrictProduction(), true);
  delete process.env.AGENTGUARD_STRICT_ENV;

  Object.assign(process.env, { NODE_ENV: "development" });
  process.env.DATABASE_URL = "postgres://placeholder.invalid/agentguard";
  assert.equal(isStrictProduction(), true);
  process.env.AGENTGUARD_ALLOW_LOCAL_DEMO = "1";
  assert.equal(isStrictProduction(), false);
});

test("strict production refuses missing variables and names them without values", () => {
  clearConfigEnv();
  process.env.AGENTGUARD_STRICT_ENV = "1";
  assert.throws(
    () => assertProductionConfig(),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /DATABASE_URL/);
      assert.match(error.message, /AGENTGUARD_MASTER_KEY/);
      assert.match(error.message, /AGENTGUARD_OWNER_SECRET/);
      assert.equal(error.variables.length, 3);
      return true;
    },
  );
  assert.throws(
    () => getMasterKey(),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /AGENTGUARD_MASTER_KEY/);
      return true;
    },
  );
});

test("strict production rejects invalid master key and short owner secret without echoing values", () => {
  clearConfigEnv();
  process.env.AGENTGUARD_STRICT_ENV = "1";
  process.env.DATABASE_URL =
    "postgres://user:db-password-sentinel@localhost:5432/agentguard";
  process.env.AGENTGUARD_MASTER_KEY = "not-valid-base64-sentinel";
  process.env.AGENTGUARD_OWNER_SECRET = "short-owner-sentinel";

  const result = validateProductionConfig();
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, 2);
  assert.throws(
    () => assertProductionConfig(),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /AGENTGUARD_MASTER_KEY/);
      assert.match(error.message, /AGENTGUARD_OWNER_SECRET/);
      assert.ok(!error.message.includes("not-valid-base64-sentinel"));
      assert.ok(!error.message.includes("short-owner-sentinel"));
      assert.ok(!error.message.includes("db-password-sentinel"));
      return true;
    },
  );

  const wrongLength = Buffer.alloc(16, 7).toString("base64");
  process.env.AGENTGUARD_MASTER_KEY = wrongLength;
  assert.throws(
    () => getMasterKey(),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /32-byte/);
      assert.ok(!error.message.includes(wrongLength));
      return true;
    },
  );
});

test("valid strict production configuration passes validation", () => {
  clearConfigEnv();
  process.env.AGENTGUARD_STRICT_ENV = "1";
  Object.assign(process.env, { NODE_ENV: "production" });
  process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/agentguard";
  process.env.AGENTGUARD_MASTER_KEY = generateMasterKey();
  process.env.AGENTGUARD_OWNER_SECRET = "o".repeat(32);
  assert.deepEqual(validateProductionConfig(), {
    ok: true,
    problems: [],
    variables: [],
  });
  assert.doesNotThrow(() => assertProductionConfig());
  assert.equal(getRuntimeMode(), "production");
});

test("local demo mode allows implicit key generation without production secrets", () => {
  clearConfigEnv();
  const dir = mkdtempSync(path.join(os.tmpdir(), "ag-local-key-"));
  try {
    process.env.AGENTGUARD_PGLITE_DIR = dir;
    assert.equal(isStrictProduction(), false);
    assert.doesNotThrow(() => assertProductionConfig());
    const key = getMasterKey();
    assert.equal(key.length, 32);
    assert.equal(existsSync(path.join(dir, "master.key")), true);
    assert.deepEqual(getMasterKey(), key);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tenant secret decryption failures surface a clean config error", async () => {
  clearConfigEnv();
  process.env.AGENTGUARD_TEST = "1";
  process.env.AGENTGUARD_MASTER_KEY = generateMasterKey();
  await resetForTests();
  await migrate();
  const tenant = await ensureTenant({ slug: "decrypt-test", kind: "owner" });
  const first = await getTenantKeyMaterial(tenant.id);
  assert.ok(first.publicKeys.ed25519);

  const wrongKey = generateMasterKey();
  process.env.AGENTGUARD_MASTER_KEY = wrongKey;
  await assert.rejects(
    () => getTenantKeyMaterial(tenant.id),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /Unable to decrypt tenant secrets/);
      assert.ok(!error.message.includes(wrongKey));
      assert.ok(!error.message.includes(first.privateKeys.ed25519));
      return true;
    },
  );
});
