import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { emailOTP } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { account, rateLimit, session, user, verification } from "@/db/schema";
import { serverEnv } from "@/env";

/**
 * Better Auth, connected as hisaab_auth (ADR 0007): it can read and write the
 * auth.* tables and call one rate-limit function, nothing else. Created on
 * first use, because `next build` runs without secrets.
 */

/**
 * Limits for sign-in. Per-IP limits are loose because carrier NAT puts many
 * phones behind one IP; the per-email limit is the one that protects inboxes.
 * Code requests are limited in requestSignInCode (src/server/sign-in.ts);
 * code checks by Better Auth's limiter on its HTTP endpoint.
 */
export const SIGN_IN_LIMITS = {
  codeRequestsPerEmail: { window: 600, max: 5 },
  codeRequestsPerIp: { window: 600, max: 30 },
  codeChecksPerIp: { window: 600, max: 30 },
  attemptsPerCode: 3,
} as const;

/**
 * Codes Better Auth generated during the current requestSignInCode call.
 *
 * Why not send from Better Auth's callback: it runs the callback through
 * runInBackgroundOrAwait, which catches and logs every error, so a failed
 * send (bad Gmail password, daily cap) still answers "sent". Instead the
 * callback only hands the code over, and our server action sends it and
 * reports failures. AsyncLocalStorage scopes the hand-over to one request.
 */
export const codeHandOver = new AsyncLocalStorage<{ email: string; otp: string }[]>();

function createAuth() {
  const env = serverEnv();
  const pool = new Pool({
    connectionString: env.authDatabaseUrl,
    max: 2,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle(pool);

  return betterAuth({
    appName: "Hisaab",
    baseURL: env.baseUrl,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: env.trustedOrigins,
    // Codes are requested only through requestSignInCode (rate-limited, and
    // it reports delivery failures); the public endpoint would bypass both.
    disabledPaths: ["/email-otp/send-verification-otp"],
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
          const box = codeHandOver.getStore();
          // Outside requestSignInCode there is no one to deliver the code.
          if (!box) throw new Error("Sign-in codes are sent only by requestSignInCode.");
          box.push({ email, otp });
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
