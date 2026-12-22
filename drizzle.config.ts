import { defineConfig } from "drizzle-kit";

// drizzle-kit runs outside Next, so load .env.local ourselves. Node's built-in
// loader means no dotenv dependency. A missing file is fine (CI sets real env).
try {
  process.loadEnvFile(".env.local");
} catch {}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  casing: "snake_case",
  // Migrations run as the schema OWNER, never as the app role.
  dbCredentials: { url: process.env.MIGRATION_DATABASE_URL ?? "" },
  strict: true,
  verbose: true,
});
