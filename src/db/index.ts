import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * Lazy database initialisation.
 *
 * The pool and the drizzle client are created on first use, never at module
 * import time: `next build` collects page data in an environment where
 * DATABASE_URL may not exist, and throwing there would break the build.
 * `db` and `pool` are proxies so existing call sites keep working unchanged.
 */

export type Database = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __nobtyPool?: Pool;
  __nobtyDb?: Database;
};

/**
 * TLS for managed Postgres. Supabase's pooler presents a chain that Node does
 * not trust from the default store, and the `sslmode` string is interpreted
 * differently by every driver, so the decision is made here instead: any remote
 * URL gets TLS, localhost does not. Pass `sslmode=verify-full` in the URL when
 * you want the certificate verified.
 */
function sslFor(connectionString: string) {
  const wantsVerification = /sslmode=verify-(ca|full)/.test(connectionString);
  if (wantsVerification) return { rejectUnauthorized: true };
  const isRemote = !/@(localhost|127\.0\.0\.1|\[::1\])/.test(connectionString);
  return isRemote ? { rejectUnauthorized: false } : undefined;
}

/**
 * `pg` re-parses `connectionString` and lets the URL's `sslmode` win over the
 * `ssl` option passed next to it. Strip the TLS parameters so the decision made
 * by `sslFor` is the only one in play.
 */
function withoutTlsParams(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    for (const key of ["sslmode", "ssl", "uselibpqcompat", "sslcert", "sslkey", "sslrootcert", "sslpassword"]) {
      url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return connectionString;
  }
}

export function getPool(): Pool {
  if (!globalForDb.__nobtyPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is required to use the database");
    }
    const max = Number(process.env.DATABASE_POOL_MAX ?? 10);
    globalForDb.__nobtyPool = new Pool({
      connectionString: withoutTlsParams(connectionString),
      ssl: sslFor(connectionString),
      max: Number.isFinite(max) && max > 0 ? Math.min(max, 50) : 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      application_name: "nobty",
    });
    globalForDb.__nobtyPool.on("error", (err) => {
      console.error("[db] idle client error", err.message);
    });
  }
  return globalForDb.__nobtyPool;
}

export function getDb(): Database {
  if (!globalForDb.__nobtyDb) {
    globalForDb.__nobtyDb = drizzle(getPool(), { schema });
  }
  return globalForDb.__nobtyDb;
}

export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

const notConfigured = (): never => {
  throw new Error("DATABASE_URL is required to use the database");
};

export const db: Database = new Proxy({} as Database, {
  get(_target, prop) {
    const real = getDb() as unknown as Record<PropertyKey, unknown>;
    const value = real[prop];
    return typeof value === "function" ? value.bind(real) : value;
  },
  apply() {
    return notConfigured();
  },
});

export const pool: Pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const real = getPool() as unknown as Record<PropertyKey, unknown>;
    const value = real[prop];
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export { schema };
