// Usage: pnpm db:provision-app   (once per environment, after the first migration)
// Needs MIGRATION_DATABASE_URL (owner) and APP_DB_PASSWORD (the password DATABASE_URL will use).
import { provisionAppLogin } from "../../src/db/migrate";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}

  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  const password = process.env.APP_DB_PASSWORD;
  if (!ownerUrl || !password) {
    throw new Error("MIGRATION_DATABASE_URL and APP_DB_PASSWORD must both be set.");
  }

  await provisionAppLogin(ownerUrl, password);
  console.warn("hisaab_app can now log in.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
