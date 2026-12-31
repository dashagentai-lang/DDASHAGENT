import type { Pool as PgPool, PoolClient as PgPoolClient } from "pg";
import { SCHEMA_SQL } from "./schema.js";

export type QueryResult<T> = {
  rows: T[];
  rowCount: number;
};

export type DbExecutor = {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
  one<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T | null>;
};

export type DbAdapter = DbExecutor & {
  readonly kind: "pglite" | "pg";
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

type PGliteInstance = {
  waitReady: Promise<void>;
  query<T>(sql: string, params?: unknown[]): Promise<{
    rows: T[];
    rowCount?: number;
    affectedRows?: number;
  }>;
  exec(sql: string): Promise<unknown>;
  transaction<T>(fn: (tx: PGliteTx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  readonly closed: boolean;
};

type PGliteTx = {
  query<T>(sql: string, params?: unknown[]): Promise<{
    rows: T[];
    rowCount?: number;
    affectedRows?: number;
  }>;
};

type GlobalWithDb = typeof globalThis & {
  __agentguardDbAdapter?: DbAdapter | null;
  __agentguardDbPromise?: Promise<DbAdapter> | null;
};

function dbGlobal(): GlobalWithDb {
  return globalThis as GlobalWithDb;
}

export function isPg(): boolean {
  const existing = dbGlobal().__agentguardDbAdapter;
  if (existing) return existing.kind === "pg";
  if (process.env.AGENTGUARD_TEST === "1") return false;
  return Boolean(process.env.DATABASE_URL?.trim());
}

function normalizePGliteResult<T>(result: {
  rows: T[];
  rowCount?: number;
  affectedRows?: number;
}): QueryResult<T> {
  const rowCount =
    typeof result.rowCount === "number"
      ? result.rowCount
      : typeof result.affectedRows === "number"
        ? result.affectedRows
        : result.rows.length;
  return { rows: result.rows, rowCount };
}

function makeExecutor(queryFn: DbExecutor["query"]): DbExecutor {
  const executor: DbExecutor = {
    query: queryFn,
    one: async <T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<T | null> => {
      const result = await queryFn<T>(sql, params);
      return result.rows.length > 0 ? result.rows[0] : null;
    },
  };
  return executor;
}

async function createPGliteAdapter(inMemory: boolean): Promise<DbAdapter> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dataDir = process.env.AGENTGUARD_PGLITE_DIR?.trim() || ".pglite";
  const instance: PGliteInstance = inMemory
    ? new PGlite()
    : new PGlite(dataDir);
  await instance.waitReady;

  const executor = makeExecutor(async <T>(
    sql: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> => {
    const result = await instance.query<T>(sql, params ?? []);
    return normalizePGliteResult(result);
  });

  return {
    kind: "pglite",
    ...executor,
    exec: async (sql: string): Promise<void> => {
      await instance.exec(sql);
    },
    transaction: async <T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> => {
      return instance.transaction(async (tx) => {
        const txExecutor = makeExecutor(async <R>(
          sql: string,
          params?: unknown[],
        ): Promise<QueryResult<R>> => {
          const result = await tx.query<R>(sql, params ?? []);
          return normalizePGliteResult(result);
        });
        return fn(txExecutor);
      });
    },
    close: async (): Promise<void> => {
      if (!instance.closed) {
        await instance.close();
      }
    },
  };
}

async function createPgAdapter(connectionString: string): Promise<DbAdapter> {
  const pgModule = await import("pg");
  const PoolCtor =
    pgModule.Pool ??
    (pgModule as unknown as { default: { Pool: typeof pgModule.Pool } }).default
      .Pool;
  const pool: PgPool = new PoolCtor({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
  });

  const normalizePgResult = <T>(result: {
    rows: T[];
    rowCount?: number | null;
  }): QueryResult<T> => ({
    rows: result.rows,
    rowCount:
      typeof result.rowCount === "number"
        ? result.rowCount
        : result.rows.length,
  });

  const executor = makeExecutor(async <T>(
    sql: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> => {
    const result = await pool.query(sql, params ?? []);
    return normalizePgResult(result as { rows: T[]; rowCount?: number | null });
  });

  return {
    kind: "pg",
    ...executor,
    exec: async (sql: string): Promise<void> => {
      await pool.query(sql);
    },
    transaction: async <T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> => {
      const client: PgPoolClient = await pool.connect();
      try {
        await client.query("BEGIN");
        const txExecutor = makeExecutor(async <R>(
          sql: string,
          params?: unknown[],
        ): Promise<QueryResult<R>> => {
          const result = await client.query(sql, params ?? []);
          return normalizePgResult(
            result as { rows: R[]; rowCount?: number | null },
          );
        });
        const value = await fn(txExecutor);
        await client.query("COMMIT");
        return value;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve the original failure.
        }
        throw error;
      } finally {
        client.release();
      }
    },
    close: async (): Promise<void> => {
      await pool.end();
    },
  };
}

export async function getDb(): Promise<DbAdapter> {
  const g = dbGlobal();
  if (g.__agentguardDbAdapter) return g.__agentguardDbAdapter;
  if (g.__agentguardDbPromise) return g.__agentguardDbPromise;

  const promise = (async () => {
    const testMode = process.env.AGENTGUARD_TEST === "1";
    const databaseUrl = process.env.DATABASE_URL?.trim();
    const adapter =
      !testMode && databaseUrl
        ? await createPgAdapter(databaseUrl)
        : await createPGliteAdapter(testMode);
    g.__agentguardDbAdapter = adapter;
    return adapter;
  })();

  g.__agentguardDbPromise = promise;
  try {
    return await promise;
  } catch (error) {
    g.__agentguardDbPromise = null;
    throw error;
  }
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  const db = await getDb();
  return db.query<T>(sql, params);
}

export async function one<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
): Promise<T | null> {
  const db = await getDb();
  return db.one<T>(sql, params);
}

export async function tx<T>(
  fn: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  const db = await getDb();
  return db.transaction(fn);
}

export async function migrate(): Promise<void> {
  const db = await getDb();
  await db.exec(SCHEMA_SQL);
}

export async function resetForTests(): Promise<void> {
  const g = dbGlobal();
  const pending = g.__agentguardDbPromise;
  const adapter = g.__agentguardDbAdapter;
  g.__agentguardDbPromise = null;
  g.__agentguardDbAdapter = null;
  if (!adapter && pending) {
    try {
      const resolved = await pending;
      await resolved.close();
    } catch {
      // Ignore failed initialization during reset.
    }
    return;
  }
  if (adapter) {
    await adapter.close();
  }
}

export function closeDb(): Promise<void> {
  return resetForTests();
}

export function json(value: unknown): string {
  return JSON.stringify(value === undefined ? null : value);
}

export function parseJson<T>(value: unknown): T {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value as T;
}
