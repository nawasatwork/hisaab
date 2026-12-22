import { z } from "zod";

/**
 * Server-side environment, validated once.
 *
 * Why validate at all: a missing or malformed variable should fail loudly at
 * the first request with a clear message, not as a confusing "connection
 * refused" deep inside a database call.
 *
 * Why lazy (a function, not a top-level constant): `next build` prerenders
 * pages without production secrets present. Reading env at import time would
 * break the build; reading it on first use doesn't.
 */
export const APP_DB_ROLE = "hisaab_app";

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Where the database is. On Vercel the Neon integration injects this, with a
  // different host for every preview branch, and with the OWNER's credentials.
  // We use only its host, port, database and options; see appDatabaseUrl.
  DATABASE_URL: postgresUrl,

  // Password of the hisaab_app role (set by `pnpm db:provision-app`).
  APP_DB_PASSWORD: z.string().min(16, "must be at least 16 characters"),

  // Set automatically by Vercel. Reported by /api/health so we can tell
  // exactly which build is live.
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema> & {
  /** The URL the app actually connects with: always as hisaab_app. */
  appDatabaseUrl: string;
};

/**
 * Swap whatever credentials DATABASE_URL carries for hisaab_app's.
 *
 * This is a security boundary, not a convenience: if the app connected with
 * the injected owner credentials, Postgres would skip every row-level
 * security policy for it. Deriving the URL here means no deployment can
 * accidentally run the app as the owner.
 */
export function deriveAppDatabaseUrl(databaseUrl: string, appPassword: string): string {
  const url = new URL(databaseUrl);
  url.username = APP_DB_ROLE;
  url.password = appPassword;
  return url.toString();
}

/** Parse an arbitrary env object. Pure, so tests can feed it anything. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    // List every problem at once; fixing one variable at a time is miserable.
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid server environment:\n${problems}`);
  }
  return {
    ...result.data,
    appDatabaseUrl: deriveAppDatabaseUrl(result.data.DATABASE_URL, result.data.APP_DB_PASSWORD),
  };
}

let cached: ServerEnv | undefined;

/** The validated environment of this process. Parsed on first call. */
export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
