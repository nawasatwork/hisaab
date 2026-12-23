import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailOTP } from "better-auth/plugins";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { account, rateLimit, session, user, verification } from "@/db/schema";
import { serverEnv } from "@/env";
import { sendEmail, signInCodeEmail } from "./email";

/**
 * Better Auth, connected as hisaab_auth (ADR 0007): it can read and write the
 * auth.* tables and call one rate-limit function, nothing else. Created on
 * first use, because `next build` runs without secrets.
 */

/** Limits for sign-in. Per-IP limits are loose because carrier NAT puts many
 * phones behind one IP; the per-email limit is the one that protects inboxes. */
export const SIGN_IN_LIMITS = {
  codeRequestsPerEmail: { window: 600, max: 5 },
  codeRequestsPerIp: { window: 600, max: 30 },
  codeChecksPerIp: { window: 600, max: 30 },
  attemptsPerCode: 3,
} as const;

function createAuth() {
  const env = serverEnv();
  const pool = new Pool({
    connectionString: env.authDatabaseUrl,
    max: 2,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle(pool);

  async function allowed(key: string, window: number, max: number): Promise<boolean> {
    const { rows } = await db.execute<{ ok: boolean }>(
      sql`select app.hit_rate_limit(${key}, ${window}, ${max}) as ok`,
    );
    return rows[0]?.ok === true;
  }

  return betterAuth({
    appName: "Hisaab",
    baseURL: env.baseUrl,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: env.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification, rateLimit },
    }),
    advanced: {
      cookiePrefix: "hisaab",
      database: { generateId: "uuid" },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // refreshed at most daily
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/email-otp/send-verification-otp": SIGN_IN_LIMITS.codeRequestsPerIp,
        "/sign-in/email-otp": SIGN_IN_LIMITS.codeChecksPerIp,
      },
    },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              prompt: "select_account",
            },
          }
        : {},
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: SIGN_IN_LIMITS.attemptsPerCode,
        storeOTP: "hashed",
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== "sign-in") return;
          const { window, max } = SIGN_IN_LIMITS.codeRequestsPerEmail;
          if (!(await allowed(`otp:${email.toLowerCase()}`, window, max))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              message: "Too many codes for this email. Wait a few minutes and try again.",
            });
          }
          // Awaited on purpose: if Gmail refuses (daily cap), the person is
          // told now instead of waiting for a code that never comes.
          await sendEmail(signInCodeEmail(email, otp));
        },
      }),
      // Lets server actions set auth cookies. Must be last.
      nextCookies(),
    ],
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  instance ??= createAuth();
  return instance;
}
