import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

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
  return url;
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

/**
 * Give hisaab_app a password and let it log in. Run once per environment, as
 * the owner. Kept out of migrations so the password never lands in git.
 */
export async function provisionAppLogin(ownerUrl: string, appPassword: string): Promise<void> {
  if (appPassword.length < 16) {
    throw new Error("The app role password must be at least 16 characters.");
  }
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    // ALTER ROLE can't take a bind parameter for the password, so quote it
    // with Postgres' own literal-escaping function instead of string-building.
    const { rows } = await client.query<{ q: string }>("SELECT quote_literal($1) AS q", [
      appPassword,
    ]);
    await client.query(`ALTER ROLE hisaab_app LOGIN PASSWORD ${rows[0]!.q}`);
  } finally {
    await client.end();
  }
}
