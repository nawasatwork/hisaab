// Usage: pnpm db:migrate   (needs MIGRATION_DATABASE_URL: the owner connection)
import { runMigrations } from "../../src/db/migrate";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}

  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (!ownerUrl) throw new Error("MIGRATION_DATABASE_URL is not set.");

  await runMigrations(ownerUrl);
  console.warn("Migrations applied.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
