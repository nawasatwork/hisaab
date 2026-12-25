import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { explicitSslMode } from "../env";

/**
 * The OWNER connection used for migrations and provisioning, in order of
 * preference:
 *   1. MIGRATION_DATABASE_URL: explicit override;
 *   2. DATABASE_URL_UNPOOLED: injected by the Neon–Vercel integration. DDL
 *      belongs on a direct connection, not through the pooler;
 *   3. DATABASE_URL: locally and in CI it already holds owner credentials.
 */
export function ownerDatabaseUrl(env: Record<string, string | undefined>): string {
  const url = env.MIGRATION_DATABASE_URL || env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
  if (!url) {
    throw new Error("Set MIGRATION_DATABASE_URL, DATABASE_URL_UNPOOLED or DATABASE_URL.");
  }
  return explicitSslMode(url);
}

/**
 * Apply every pending migration in /drizzle, connected as the schema owner.
 *
 * Shared by the CLI (scripts/db/migrate.ts), CI and the integration tests, so
 * the code path that builds the test database is the one that builds
 * production.
 */
export async function runMigrations(ownerUrl: string): Promise<void> {
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await migrate(drizzle(client), {
      migrationsFolder: path.join(process.cwd(), "drizzle"),
    });
  } finally {
    await client.end();
  }
}

/** The login roles the running code uses. Each gets its password from env. */
export const LOGIN_ROLES = {
  hisaab_app: "APP_DB_PASSWORD",
  hisaab_auth: "AUTH_DB_PASSWORD",
} as const;
export type LoginRole = keyof typeof LOGIN_ROLES;

/**
 * Let the login roles log in, with passwords from the environment. Run as the
 * owner after migrations, on every deploy (it's idempotent), so preview
 * branches and password rotations need no manual step. Kept out of
 * migrations so no password ever lands in git.
 */
export async function provisionLogins(
  ownerUrl: string,
  passwords: Record<LoginRole, string | undefined>,
): Promise<void> {
  const entries = Object.entries(passwords) as [LoginRole, string | undefined][];
  for (const [role, password] of entries) {
    if (!password || password.length < 16) {
      throw new Error(`${LOGIN_ROLES[role]} must be set to at least 16 characters.`);
    }
  }
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    for (const [role, password] of entries) {
      // ALTER ROLE can't take a bind parameter for the password, so quote it
      // with Postgres' own literal-escaping function instead of string-building.
      // The role name comes from LOGIN_ROLES, a constant, never from input.
      const { rows } = await client.query<{ q: string }>("SELECT quote_literal($1) AS q", [
        password,
      ]);
      await client.query(`ALTER ROLE ${role} LOGIN PASSWORD ${rows[0]!.q}`);
    }
  } finally {
    await client.end();
  }
}
