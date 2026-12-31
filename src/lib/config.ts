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
  return process.env.AGENTGUARD_TEST === "1";
}

export function localDemoAllowed(): boolean {
  return process.env.AGENTGUARD_ALLOW_LOCAL_DEMO === "1";
}

/**
 * Strict production mode is active when any of the following holds:
 * - AGENTGUARD_STRICT_ENV=1 (explicit override, always wins)
 * - NODE_ENV=production and AGENTGUARD_TEST is not "1" (unless local demo is allowed)
 * - DATABASE_URL is set and AGENTGUARD_ALLOW_LOCAL_DEMO is not "1" (unless AGENTGUARD_TEST=1)
 *
 * Local PGlite demo mode is the inverse: tests, non-production runs with no
 * database URL, or any run explicitly opting in with AGENTGUARD_ALLOW_LOCAL_DEMO=1.
 */
export function isStrictProduction(): boolean {
  if (env("AGENTGUARD_STRICT_ENV") === "1") return true;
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

  const masterKey = env("AGENTGUARD_MASTER_KEY");
  if (!masterKey) {
    problems.push(
      "AGENTGUARD_MASTER_KEY is required (base64-encoded 32-byte key)",
    );
    variables.push("AGENTGUARD_MASTER_KEY");
  } else {
    try {
      parseMasterKey(masterKey);
    } catch {
      problems.push(
        "AGENTGUARD_MASTER_KEY must be valid base64 that decodes to exactly 32 bytes",
      );
      variables.push("AGENTGUARD_MASTER_KEY");
    }
  }

  const ownerSecret = process.env.AGENTGUARD_OWNER_SECRET;
  if (!ownerSecret || ownerSecret.length < OWNER_SECRET_MIN_LENGTH) {
    problems.push(
      `AGENTGUARD_OWNER_SECRET is required and must be at least ${OWNER_SECRET_MIN_LENGTH} characters`,
    );
    variables.push("AGENTGUARD_OWNER_SECRET");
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
