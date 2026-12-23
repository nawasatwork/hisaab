# ADR 0007: Better Auth, in its own schema and role

- Status: Accepted (chosen by tech lead, 2026-12-23)
- Date: 2026-12-23
- Builds on: [ADR 0003](0003-authentication.md) (Google + email code), [ADR 0004](0004-postgres-provider.md) (Neon, `hisaab_app`)

## Context

ADR 0003 chose the sign-in methods: Google, plus a 6-digit email code sent over Gmail SMTP. It left the library open. Requirements:

- Users, sessions and codes live in **our** Postgres (strictly free; RLS needs the user id).
- Works with Next.js 16 (App Router, `proxy.ts`, Cache Components) and Drizzle.
- Codes are single-use, short-lived, attempt-limited and not stored in plain text.
- Sign-in endpoints are rate-limited, with counters in our database (no new service).

## Options

|     | Option                                     | For                                                                                                                                            | Against                                                                                          |
| --- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A   | **Better Auth 1.7**                        | Actively developed. Drizzle adapter, email-OTP plugin (hashed storage, attempt limit), database-backed rate limiting, a Next.js cookie helper. | A large dependency we don't control. Its tables follow its naming, not ours.                     |
| B   | Auth.js v5                                 | Widely known.                                                                                                                                  | v5 has been in beta for years. The project is in security-patch mode under the Better Auth team. |
| C   | Our own, on small libraries (Arctic, Oslo) | Every line is ours to explain.                                                                                                                 | Most code to own in the most security-sensitive area. Easy to get subtly wrong.                  |

## Decision

**Better Auth**, configured as follows.

- **Separate schema and role.** Its tables (`user`, `session`, `account`, `verification`, `rate_limit`) live in a Postgres schema called `auth`. Better Auth connects as a role, **`hisaab_auth`**, that can use only that schema. The app role `hisaab_app` has no access to schema `auth` at all, so a bug in app code (or a SQL injection) can't read session tokens or codes. The reverse holds too: `hisaab_auth` can't touch group or ledger data.
- **Email code:** 6 digits, 5-minute expiry, 3 attempts, stored **hashed**, rotated on resend. The code is sent through `nodemailer` and Gmail SMTP with an app password. In tests and CI the transport writes to a local file instead, so E2E tests can read the code. Production refuses that transport at startup.
- **Google:** offered only where `GOOGLE_CLIENT_ID` is set. Google needs every redirect URI registered in advance, and preview URLs change per branch. So Google sign-in works on production (and locally); **the email code works everywhere**.
- **Sessions:** database sessions, httpOnly, `Secure`, `SameSite=Lax` cookie. The server re-checks the session on every request. `proxy.ts` only does a fast "no cookie, go to sign-in" redirect, so it's an optimisation, never the security check.
- **Rate limiting:** Better Auth's limiter with `storage: "database"`. Stricter custom rules apply to the code-request and code-verify endpoints. The client IP comes from `x-forwarded-for`, which Vercel overwrites, so clients can't spoof it.
- **Passwords provisioned at deploy:** both role passwords come from environment variables and are set by an idempotent `pnpm db:provision` step that runs in the build after migrations. This replaces M0's manual step and fixes preview branches automatically.

## Consequences

- One more role and one more secret (`AUTH_DB_PASSWORD`), plus `BETTER_AUTH_SECRET`, the Google client id/secret and the Gmail credentials.
- Better Auth upgrades are pinned and read before bumping. The integration tests exercise its tables through the real role, so a schema change in a new version fails CI rather than production.
- Account deletion (M8) has to delete from both schemas. The foreign key from `group_members.user_id` to `auth.user` uses `ON DELETE SET NULL`, so a deleted user's spot becomes a ghost and the ledger stays intact (see [ADR 0008](0008-authorization-model.md)).

## Sources

- [Better Auth changelog](https://better-auth.com/changelog); installed version 1.7.31 (option types read from the package itself)
- [Auth.js is now part of Better Auth](https://better-auth.com/blog/authjs-joins-better-auth)
- Next.js 16 docs in `node_modules/next/dist/docs/app/guides/authentication*.md`
