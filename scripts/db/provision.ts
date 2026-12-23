// Usage: pnpm db:provision   (runs on every deploy, after migrations)
// Connects as the owner (see ownerDatabaseUrl) and lets hisaab_app and
// hisaab_auth log in with APP_DB_PASSWORD and AUTH_DB_PASSWORD.
import { ownerDatabaseUrl, provisionLogins } from "../../src/db/migrate";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}

  await provisionLogins(ownerDatabaseUrl(process.env), {
    hisaab_app: process.env.APP_DB_PASSWORD,
    hisaab_auth: process.env.AUTH_DB_PASSWORD,
  });
  console.warn("hisaab_app and hisaab_auth can log in.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
