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
export const AUTH_DB_ROLE = "hisaab_auth";

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });
const rolePassword = z.string().min(16, "must be at least 16 characters");
const optional = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    // Where the database is. On Vercel the Neon integration injects this, with a
    // different host for every preview branch, and with the OWNER's credentials.
    // We use only its host, port, database and options; see deriveRoleUrl.
    DATABASE_URL: postgresUrl,

    // Passwords of the two login roles (set on every deploy by `pnpm db:provision`).
    APP_DB_PASSWORD: rolePassword,
    AUTH_DB_PASSWORD: rolePassword,

    // Better Auth signs cookies and tokens with this. 32+ random characters.
    BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
    // Optional: the public URL. Derived from Vercel's variables when unset.
    BETTER_AUTH_URL: z.url().optional(),

    // Google sign-in is offered only when both are set (ADR 0007).
    GOOGLE_CLIENT_ID: optional,
    GOOGLE_CLIENT_SECRET: optional,

    // How sign-in codes are delivered. "file" writes them to EMAIL_FILE_PATH so
    // local runs and E2E tests can read them; production refuses it.
    EMAIL_TRANSPORT: z.enum(["smtp", "file"]).default("smtp"),
    EMAIL_FILE_PATH: z.string().default(".mail/outbox.jsonl"),
    GMAIL_USER: optional,
    GMAIL_APP_PASSWORD: optional,

    // The real-time service (ADR 0011): its https URL and the secret it shares
    // with the app. Live updates are on only when both are set; without them
    // the group screen still refreshes when the tab comes back.
    REALTIME_URL: z.url({ protocol: /^https?$/ }).optional(),
    REALTIME_SECRET: z.string().min(32, "must be at least 32 characters").optional(),

    // Set automatically by Vercel.
    VERCEL_ENV: z.enum(["production", "preview", "development"]).optional(),
    VERCEL_URL: optional,
    VERCEL_BRANCH_URL: optional,
    VERCEL_PROJECT_PRODUCTION_URL: optional,
    // Reported by /api/health so we can tell exactly which build is live.
    VERCEL_GIT_COMMIT_SHA: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_CLIENT_SECRET"],
        message: "set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither",
      });
    }
    if (Boolean(env.REALTIME_URL) !== Boolean(env.REALTIME_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["REALTIME_SECRET"],
        message: "set both REALTIME_URL and REALTIME_SECRET, or neither",
      });
    }
    if (env.EMAIL_TRANSPORT === "smtp" && !(env.GMAIL_USER && env.GMAIL_APP_PASSWORD)) {
      ctx.addIssue({
        code: "custom",
        path: ["GMAIL_APP_PASSWORD"],
        message: "EMAIL_TRANSPORT=smtp needs GMAIL_USER and GMAIL_APP_PASSWORD",
      });
    }
    if (env.EMAIL_TRANSPORT === "file" && env.VERCEL_ENV === "production") {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_TRANSPORT"],
        message: "the file transport is for tests; production must send real email",
      });
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema> & {
  /** The URL the app's domain code connects with: always as hisaab_app. */
  appDatabaseUrl: string;
  /** The URL Better Auth connects with: always as hisaab_auth. */
  authDatabaseUrl: string;
  /** Public origin of this deployment, e.g. https://hisaab-cyan-zeta.vercel.app */
  baseUrl: string;
  /** Origins allowed to make auth requests (this deployment's URLs). */
  trustedOrigins: string[];
  googleEnabled: boolean;
  /** The real-time service, when configured. */
  realtime: { url: string; secret: string } | null;
};

/**
 * Swap whatever credentials DATABASE_URL carries for a login role's.
 *
 * This is a security boundary, not a convenience: if the app connected with
 * the injected owner credentials, Postgres would skip every row-level
 * security policy for it. Deriving the URL here means no deployment can
 * accidentally run the app as the owner.
 */
export function deriveRoleUrl(databaseUrl: string, role: string, password: string): string {
  const url = new URL(explicitSslMode(databaseUrl));
  url.username = role;
  url.password = password;
  return url.toString();
}

/**
 * Neon's URLs say `sslmode=require`. node-postgres treats require, prefer and
 * verify-ca as verify-full (check the certificate and the host name), and
 * logs a deprecation warning on every new connection saying so. Spell out
 * what already happens, so the logs only show real problems.
 */
export function explicitSslMode(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  const mode = url.searchParams.get("sslmode");
  if (mode === "require" || mode === "prefer" || mode === "verify-ca") {
    url.searchParams.set("sslmode", "verify-full");
  }
  return url.toString();
}

/** Kept for the M0 tests and callers. */
export function deriveAppDatabaseUrl(databaseUrl: string, appPassword: string): string {
  return deriveRoleUrl(databaseUrl, APP_DB_ROLE, appPassword);
}

const https = (host: string | undefined) => (host ? `https://${host}` : undefined);

/**
 * Where this deployment lives. Production uses the stable production domain
 * (so OAuth redirect URIs match); previews use their branch URL.
 */
export function resolveBaseUrl(env: {
  BETTER_AUTH_URL?: string | undefined;
  VERCEL_ENV?: string | undefined;
  VERCEL_URL?: string | undefined;
  VERCEL_BRANCH_URL?: string | undefined;
  VERCEL_PROJECT_PRODUCTION_URL?: string | undefined;
}): string {
  const url =
    env.BETTER_AUTH_URL ??
    (env.VERCEL_ENV === "production" ? https(env.VERCEL_PROJECT_PRODUCTION_URL) : undefined) ??
    https(env.VERCEL_BRANCH_URL) ??
    https(env.VERCEL_URL) ??
    "http://localhost:3000";
  return new URL(url).origin;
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
  const env = result.data;
  const baseUrl = resolveBaseUrl(env);
  const trustedOrigins = [
    baseUrl,
    https(env.VERCEL_URL),
    https(env.VERCEL_BRANCH_URL),
    https(env.VERCEL_PROJECT_PRODUCTION_URL),
  ].filter((o): o is string => Boolean(o));
  return {
    ...env,
    appDatabaseUrl: deriveRoleUrl(env.DATABASE_URL, APP_DB_ROLE, env.APP_DB_PASSWORD),
    authDatabaseUrl: deriveRoleUrl(env.DATABASE_URL, AUTH_DB_ROLE, env.AUTH_DB_PASSWORD),
    baseUrl,
    trustedOrigins: [...new Set(trustedOrigins)],
    googleEnabled: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    realtime:
      env.REALTIME_URL && env.REALTIME_SECRET
        ? { url: new URL(env.REALTIME_URL).origin, secret: env.REALTIME_SECRET }
        : null,
  };
}

let cached: ServerEnv | undefined;

/** The validated environment of this process. Parsed on first call. */
export function serverEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
