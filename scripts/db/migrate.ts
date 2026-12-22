// Usage: pnpm db:migrate   (connects as the owner; see ownerDatabaseUrl)
import { ownerDatabaseUrl, runMigrations } from "../../src/db/migrate";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}

  await runMigrations(ownerDatabaseUrl(process.env));
  console.warn("Migrations applied.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
