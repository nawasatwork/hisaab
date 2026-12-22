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
const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // The app connects as `hisaab_app`: a role that owns nothing and cannot
  // bypass row-level security. Migrations use a separate owner URL (see
  // drizzle.config.ts), which the running app never sees.
  DATABASE_URL: z
    .url({ protocol: /^postgres(ql)?$/ })
    .describe("Postgres URL for the hisaab_app role"),

  // Set automatically by Vercel. Reported by /api/health so we can tell
  // exactly which build is live.
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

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
  return result.data;
}

let cached: ServerEnv | undefined;

/** The validated environment of this process. Parsed on first call. */
export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
