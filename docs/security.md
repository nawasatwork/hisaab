# Security review

M8, 2026-12-28. Every item is either **in place** with the test or file that shows it, **fixed** in M8, or **accepted** with the reason. Re-run at each milestone that adds a way in.

Decisions: [ADR 0014](adr/0014-production-readiness.md). Earlier foundations: [ADR 0007](adr/0007-auth-library-and-sessions.md) (auth), [ADR 0008](adr/0008-authorization-model.md) (RLS and checked functions), [explain/rls.md](explain/rls.md).

## Findings fixed in M8

| #   | Finding                                                                                                                                                                                                 | Fix                                                                                                      | Proof                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| F1  | No Content-Security-Policy or other hardening headers                                                                                                                                                   | `src/security/headers.ts`, on every response                                                             | `headers.test.ts`; e2e `security.spec.ts` (headers, and no violation in the main flow)        |
| F2  | Errors weren't reported anywhere; no error screens (a crash showed Next's default page)                                                                                                                 | Sentry, `error.tsx`, `global-error.tsx`                                                                  | e2e `monitoring.spec.ts`                                                                      |
| F3  | A failed query's error message includes its parameters (what someone typed). It went to the server log, and would have gone to Sentry                                                                   | Parameters are removed from messages and stacks before logging or reporting                              | `monitoring.test.ts` "drops a failed query's parameters", "mask the message inside the stack" |
| F4  | Rate-limit keys stored email and IP addresses in plain text for up to a day                                                                                                                             | Keys are SHA-256 hashed in the app before they reach the database (migration 0013, expand then contract) | `rate-limit-hash.test.ts`                                                                     |
| F5  | `setMemberRole` trusted its `role` argument's TypeScript type. Server action arguments come from the network. (The database's check constraint already refused bad values, but as a 500, not a message) | The action checks the value                                                                              | `src/server/actions.ts`                                                                       |
| F6  | No dependency audit                                                                                                                                                                                     | `pnpm audit --prod --audit-level high` in CI                                                             | CI "Format, lint, typecheck"                                                                  |
| F7  | No way to export your data or delete your account                                                                                                                                                       | `/account`: JSON and CSV export, deletion that anonymizes                                                | `account-deletion.test.ts`, e2e `account.spec.ts`                                             |
| F8  | No backups beyond Neon's 6-hour restore window                                                                                                                                                          | Nightly encrypted dumps, 30 days                                                                         | [restore drill](runbooks/restore.md)                                                          |

## Checklist

### Headers

- [x] **Content-Security-Policy**, built with the app so static pages stay static. `default-src 'self'`; connections only to this site and the real-time service's WebSocket; `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`; `upgrade-insecure-requests` on Vercel.
- [x] **Accepted: `script-src 'unsafe-inline'`.** Next.js puts each page's data in inline scripts that differ per request, so they can't be hashed in advance. Checked by building with Next's experimental SRI: 9 inline scripts remained. Nonces would make every page render per request (ADR 0014, decision 3). What limits the risk: React escapes all text; the only `dangerouslySetInnerHTML` is the theme script, a constant; no user content ever becomes HTML; and `connect-src` keeps a script from sending data to another site with `fetch`.
- [x] `style-src 'unsafe-inline'`: Motion sets style attributes. CSS injection needs an HTML injection first, which React prevents.
- [x] `Strict-Transport-Security` (2 years, subdomains), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` (camera, microphone, location, payment, USB, topics all off).
- [x] `Referrer-Policy: no-referrer`: invite links carry a token in the path, and must never be sent to another site.
- [x] `/sw.js` is never cached (ADR 0013).

### Cross-site request forgery

- [x] **Server actions:** Next.js compares the `Origin` header with the host and refuses a mismatch.
- [x] **Sync API:** requires the `X-Hisaab-Sync` header. Another site can only send it after a CORS preflight, which is never granted (ADR 0012).
- [x] **Sign-in (Better Auth):** checks the origin against `trustedOrigins` (`src/env.ts`).
- [x] **Session cookie:** `httpOnly`, `SameSite=Lax` (e2e `security.spec.ts`); `Secure` with the `__Secure-` prefix whenever the site is on HTTPS (Better Auth decides from the base URL; `node_modules/better-auth/dist/cookies`).
- [x] **Export routes** are GET and change nothing. Another site can make the browser fetch them but can't read the answer (no CORS headers).
- [x] `/api/monitoring` takes no cookies and changes nothing of anyone's.

### Input validation (every way in)

| Way in                                          | Checks                                                                                                                                                                 |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server actions (`src/server/actions.ts`)        | Session re-checked; ids must be UUIDs; text trimmed and length-checked; then one checked database function, which re-checks membership, role and every rule (ADR 0008) |
| `requestSignInCode`                             | Email shape and length; per-email and per-IP limits                                                                                                                    |
| `deleteAccount`                                 | Session; typed confirmation; the database function acts only on the caller's own account                                                                               |
| `liveTicket`                                    | Session; UUID; active member; 120 per hour                                                                                                                             |
| `/api/groups/:id/sync`                          | Protocol header; session; UUID; zod schemas on every op; batch size; pull and write limits                                                                             |
| `/api/groups/:id/export`, `/api/account/export` | Session; UUID; reads go through RLS (only what you can see); 30 and 10 per hour                                                                                        |
| `/api/monitoring`                               | Size ≤ 64 KB; only error reports (no sessions, replays, attachments); scrubbed again; 30 per IP per hour; forwarded only to the configured project                     |
| `/api/monitoring/drill`                         | Off without `ERROR_DRILL_TOKEN`; token compared in constant time; 404 otherwise                                                                                        |
| `/api/auth/*`                                   | Better Auth; codes stored hashed, 3 attempts per code, IP limits                                                                                                       |
| `/api/health`                                   | No input except `?check=realtime`; answers one word, never a URL or secret                                                                                             |

- [x] **The database enforces the rules even if the app is bypassed:** RLS on every table, writes only through checked functions, append-only ledger, split sums at commit (M2–M4 integration tests).
- [x] **CSV export defuses formulas:** a cell starting with `= + - @` gets an apostrophe (`export.test.ts`, e2e `account.spec.ts`).
- [x] **Open redirects:** `next=` goes through `safeNext` (same origin only).

### Secrets

- [x] Validated at startup (`src/env.ts`); production refuses the test email transport; the app can't run with owner credentials (`env.test.ts`).
- [x] **None in the browser bundle.** Checked 2026-12-28 by searching the built browser files for every secret value in `.env.local` (none found). The only public build values are the release id and the deploy environment.
- [x] **None in git history.** Searched every commit for connection strings with passwords, private keys, and GitHub, Slack and AWS token shapes. The only hits are local test passwords and documentation placeholders.
- [x] `.env.local` is gitignored. Production secrets live in Vercel and GitHub secrets.
- [x] The backup's database URL is a GitHub secret, used only by the scheduled job on `main`, never by pull requests.
- [x] The backup private key never leaves the tech lead's machine. GitHub has only the public key.

### Dependencies

- [x] `pnpm audit --prod --audit-level high` passes in CI.
- [x] **Accepted:** one moderate advisory, [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) in esbuild 0.18, via `drizzle-kit`. It affects esbuild's development server, which this project never runs. It goes away when `drizzle-kit` updates.
- [x] Sentry's core and browser libraries, not `@sentry/nextjs`, which brings OpenTelemetry and a build plugin. Each new dependency is justified in ADR 0014.

### Privacy and logs

- [x] Error reports carry no user, cookies, headers, bodies, query strings or local variables; emails and long numbers are masked; breadcrumbs keep only where the person navigated (`monitoring.test.ts`).
- [x] Logs are one JSON line per event, with ids, counts and statuses only. Error messages are masked the same way.
- [x] Analytics: no cookies; addresses are reduced to the kind of screen (no ids, invite tokens or query strings) (`analytics.test.ts`).
- [x] Deleting an account removes the account, sessions, sign-in codes and counters that name the email. The person's memberships become "Former member".
- [x] **Accepted:** what someone wrote into a shared group (expense descriptions, notes) stays after they delete their account. It's part of the group's history, and other people's records depend on it (ADR 0014, decision 1).

### Availability and abuse

- [x] Rate limits: sign-in codes (per email and per IP), group creation, ghost members, invites (create and redeem, per user and per IP), live tickets, sync pulls and writes, exports, error reports.
- [x] **Accepted:** someone could use up Sentry's 5,000 monthly errors with the public tunnel from many IP addresses. Effect: error reports stop until next month; the app keeps working. The free plan has no overage charge.
- [x] Health check at `/api/health` (database and release); `?check=realtime` for the real-time service.

### Not done (and why)

- **No web application firewall or bot protection:** nothing free fits without a custom domain. Rate limits cover the sensitive endpoints.
- **No penetration test by a third party.** This review is by the team that built it.
- **No source maps uploaded to Sentry:** it would need a Sentry auth token in the build. Stack traces point into minified files; the release id identifies the build.
