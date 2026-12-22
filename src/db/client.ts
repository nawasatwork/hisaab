import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { serverEnv } from "@/env";
import * as schema from "./schema";

/**
 * One connection pool per server instance, created on first use.
 *
 * Connects as hisaab_app (see deriveAppDatabaseUrl), never as the owner. Kept small
 * because serverless instances are many and short-lived and Neon's free tier
 * limits connections; the Neon pooler multiplexes behind it.
 */
let pool: Pool | undefined;

export function getPool(): Pool {
  pool ??= new Pool({
    connectionString: serverEnv().appDatabaseUrl,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
  });
  return pool;
}

export function getDb() {
  return drizzle(getPool(), { schema, casing: "snake_case" });
}
