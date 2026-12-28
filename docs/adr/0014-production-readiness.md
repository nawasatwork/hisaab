# ADR 0014: Production readiness: errors, logs, analytics, security, backups, your data

- Status: Accepted (options chosen by the tech lead at the start of M8)
- Date: 2026-12-28
- Builds on: [0004 Postgres provider](0004-postgres-provider.md), [0008 Authorization](0008-authorization-model.md), [0012 Offline sync](0012-offline-sync.md), [0013 PWA and performance](0013-pwa-and-performance.md)
- Explain-back: [production.md](../explain/production.md). Review: [security.md](../security.md). Runbooks: [restore](../runbooks/restore.md), [error alert drill](../runbooks/error-alert-drill.md), [expand and contract](../runbooks/expand-contract.md)

## Context

M8: before real users arrive (M9), Hisaab must tell us when it breaks, survive losing its database, change its schema without downtime, let people take their data and leave, and pass a security review. Everything stays on free tiers.

## Decisions (made by the tech lead)

1. **Deleting an account anonymizes.** The account, email, sessions and sign-in codes go. In each group the person becomes "Former member", and the ledger rows that point at that membership stay, so everyone else's history and balances still add up. Unsettled balances are shown first, but they don't block deletion.
   - The rejected options: refuse deletion until settled (one flatmate who never pays could block someone from leaving), or erase their entries (breaks the append-only ledger and changes other people's balances without them doing anything).
   - Where the person was the only admin, the longest-standing member becomes admin: a group keeps an admin (a database rule), and a deleted account can't be asked later.
2. **Backups: nightly, encrypted, in GitHub.** `pg_dump` (Postgres 17 client, matching Neon) piped straight into `age` with the tech lead's public key, kept 30 days as a workflow artifact. The repository is public; the file is unreadable without the private key, which never leaves the tech lead's machine.
   - The rejected options: Neon's restore window alone (6 hours on the free plan: a problem noticed the next morning couldn't be undone), or Google Drive (one more credential to keep secret).
3. **The Content-Security-Policy keeps static pages static.** It's built with the app. A nonce-based policy would make every page render on the server per request, losing the static shells M7's numbers depend on.
   - Scripts still need `'unsafe-inline'`. That was checked, not assumed: with Next's experimental hash-based option (SRI), pages still had 9 inline scripts, because Next puts each page's data in inline scripts that differ per request. Everything else is locked down. The gap and what limits it are in security.md.
4. **Analytics: Vercel Web Analytics.** No cookies (no consent banner), 50,000 events a month free, and collection pauses rather than charges past that. Addresses are reduced to the kind of screen before sending: no group ids, invite tokens or query strings.

## Design

- **Errors (Sentry, free Developer plan):**
  - **Server:** Sentry's core library only, not `@sentry/nextjs`, which brings OpenTelemetry and a build plugin. Those would add to every cold start, and errors are all we send. Next's `onRequestError` (`src/instrumentation.ts`) and `log.error` report; each report waits up to 2 s to leave, because Vercel may freeze the function after the response.
  - **Browser:** listening for errors ships with every page (a few lines). The Sentry browser library (24 KB compressed) is fetched only when there's an error to send, so it never competes with the first render. At most 5 reports per page load.
  - **The tunnel:** browser reports go to `/api/monitoring`, which accepts only error reports (≤ 64 KB, 30 per IP per hour), scrubs them again, and forwards them to the project in `SENTRY_DSN`. So the CSP's connections stay "this site only", and the DSN is read at request time, not built into the bundle.
  - **Scrubbing** (`src/monitoring/scrub.ts`), for everything sent: no user, cookies, headers, bodies, query strings, local variables or click breadcrumbs. Emails, long numbers and a failed query's parameters are masked.
  - **Error screens:** `error.tsx` and `global-error.tsx` (there were none). Errors that came from the server carry a digest and were already reported there, so the browser doesn't report them twice.
- **Logs** (`src/server/log.ts`): one JSON object per line (level, event, release, ids, counts), searchable in Vercel's logs. Never names, descriptions or amounts.
- **The alert, end to end:** in CI, a stand-in Sentry server receives a real server error and a real browser error (`tests/e2e/monitoring.spec.ts`). In production, a token-gated endpoint throws on purpose, so the real alert email can be drilled (runbook).
- **Security headers** (`src/security/headers.ts`): CSP, HSTS, `nosniff`, `X-Frame-Options`, COOP, `Referrer-Policy: no-referrer` (invite tokens are in paths), and a Permissions-Policy. An e2e test walks the main flow and fails on any CSP violation, with a positive control proving the watcher works.
- **Export:** `/api/account/export` (everything you can see, JSON with exact paisa and decimals) and `/api/groups/:id/export` (CSV for spreadsheets). Read as you, through RLS, by paging the same `readChanges` the sync uses. CSV cells that start like a formula are defused.
- **Deletion:** `app.delete_my_account()` (migration 0012), one transaction, SECURITY DEFINER because the app role can't touch the auth schema. It acts only on the signed-in person. The browser wipes its copy only after the server has succeeded.
- **Expand then contract, one real example:** rate-limit keys move to SHA-256 hashes (migration 0013 expands; 0014 contracts in the next release). The runbook explains why Vercel's build-time migrations make this necessary.
- **Restore drill** (`pnpm backup:drill`): download, decrypt, restore into an empty Postgres 17, check balances, seq gaps and split sums, time each step. `--self-test` runs the whole path on local data with a throwaway key.

## Consequences

- **Dependencies added:** `@sentry/core` and `@sentry/browser` (pinned to 11.29.0; required by the brief; the lightest official option), `@vercel/analytics` (2.0.1; official, a few KB, cookieless). Each is loaded only where needed.
- **Stack traces are minified** in Sentry: uploading source maps needs a Sentry auth token in every build. Possible later; not needed to find a bug's release and route.
- **What someone wrote stays after they delete their account** (descriptions, notes in shared groups). It's the group's history.
- **A backup is at most a day old**, and Neon's 6-hour window covers the most recent mistakes. Restoring loses what was written after the backup.
- **The CSP allows inline scripts.** If a future Next version can hash or nonce its inline data without dynamic rendering, tighten `script-src`.
- **Free tier:** the backup job takes about a minute of Actions time a night (free for public repositories). Sentry: 5,000 errors a month; abuse could use that up and pause reporting, not break the app. Analytics pauses at 50,000 events a month.
