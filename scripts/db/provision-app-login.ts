// Usage: pnpm db:provision-app   (once per database, after the first migration)
// Connects as the owner (see ownerDatabaseUrl) and gives hisaab_app the APP_DB_PASSWORD.
// Neon branches copy roles from their parent, so previews don't need this step.
import { ownerDatabaseUrl, provisionAppLogin } from "../../src/db/migrate";

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}

  const password = process.env.APP_DB_PASSWORD;
  if (!password) throw new Error("APP_DB_PASSWORD must be set.");

  await provisionAppLogin(ownerDatabaseUrl(process.env), password);
  console.warn("hisaab_app can now log in.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
