import { parseMasterKey } from "./crypto.js";

export type RuntimeMode = "production" | "local-demo";

export const OWNER_SECRET_MIN_LENGTH = 32;

export class ConfigError extends Error {
  readonly variables: string[];

  constructor(message: string, variables: string[]) {
    super(message);
    this.name = "ConfigError";
    this.variables = variables;
  }
}

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function isTestMode(): boolean {
  return process.env.DDASHAGENT_TEST === "1";
}

export function localDemoAllowed(): boolean {
  return process.env.DDASHAGENT_ALLOW_LOCAL_DEMO === "1";
}

/**
 * Strict production mode is active when any of the following holds:
 * - DDASHAGENT_STRICT_ENV=1 (explicit override, always wins)
 * - NODE_ENV=production and DDASHAGENT_TEST is not "1" (unless local demo is allowed)
 * - DATABASE_URL is set and DDASHAGENT_ALLOW_LOCAL_DEMO is not "1" (unless DDASHAGENT_TEST=1)
 *
 * Local PGlite demo mode is the inverse: tests, non-production runs with no
 * database URL, or any run explicitly opting in with DDASHAGENT_ALLOW_LOCAL_DEMO=1.
 */
export function isStrictProduction(): boolean {
  if (env("DDASHAGENT_STRICT_ENV") === "1") return true;
  if (localDemoAllowed()) return false;
  if (isTestMode()) return false;
  if (process.env.NODE_ENV === "production") return true;
  if (env("DATABASE_URL").length > 0) return true;
  return false;
}

export function getRuntimeMode(): RuntimeMode {
  return isStrictProduction() ? "production" : "local-demo";
}

export function validateProductionConfig(): {
  ok: boolean;
  problems: string[];
  variables: string[];
} {
  const problems: string[] = [];
  const variables: string[] = [];

  if (!env("DATABASE_URL")) {
    problems.push("DATABASE_URL is required");
    variables.push("DATABASE_URL");
  }

  const masterKey = env("DDASHAGENT_MASTER_KEY");
  if (!masterKey) {
    problems.push(
      "DDASHAGENT_MASTER_KEY is required (base64-encoded 32-byte key)",
    );
    variables.push("DDASHAGENT_MASTER_KEY");
  } else {
    try {
      parseMasterKey(masterKey);
    } catch {
      problems.push(
        "DDASHAGENT_MASTER_KEY must be valid base64 that decodes to exactly 32 bytes",
      );
      variables.push("DDASHAGENT_MASTER_KEY");
    }
  }

  const ownerSecret = process.env.DDASHAGENT_OWNER_SECRET;
  if (!ownerSecret || ownerSecret.length < OWNER_SECRET_MIN_LENGTH) {
    problems.push(
      `DDASHAGENT_OWNER_SECRET is required and must be at least ${OWNER_SECRET_MIN_LENGTH} characters`,
    );
    variables.push("DDASHAGENT_OWNER_SECRET");
  }

  return { ok: problems.length === 0, problems, variables };
}

export function assertProductionConfig(): void {
  if (!isStrictProduction()) return;
  const result = validateProductionConfig();
  if (result.ok) return;
  throw new ConfigError(
    `Production configuration check failed: ${result.problems.join("; ")}`,
    result.variables,
  );
}

export function describeConfigError(error: unknown): string {
  if (error instanceof ConfigError) return error.message;
  if (error instanceof Error) return error.message;
  return "Configuration error";
}
