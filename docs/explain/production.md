# Running it for real: errors, backups, schema changes, your data

Milestone M8. Decision record: [ADR 0014](../adr/0014-production-readiness.md). Review: [security.md](../security.md). Runbooks: [restore](../runbooks/restore.md), [error alert drill](../runbooks/error-alert-drill.md), [expand and contract](../runbooks/expand-contract.md).

Code:

- `src/monitoring/`: `scrub.ts` (what a report may carry), `server.ts` (server reporter), `client.ts` + `browser.ts` (browser reporter, loaded on demand), `tunnel.ts` (checks browser reports), `analytics.ts`.
- `src/server/log.ts`: structured logs. `src/instrumentation.ts`: every request error.
- `src/security/headers.ts`: CSP and the other headers.
- `src/domain/export.ts`, `src/server/export.ts`: JSON and CSV export. `drizzle/0012_account_deletion.sql`: deletion.
- `drizzle/0013_rate_limit_key_hash_expand.sql`: the expand-then-contract example.
- `.github/workflows/backup.yml`, `scripts/backup/restore-drill.ts`: backups and the drill.

## 1. In plain words

- **When something breaks, we hear about it, without hearing about anyone.** A server error is logged as one JSON line and sent to Sentry. A browser error is sent to Sentry through our own site. Before anything leaves, names, emails, amounts, cookies, query strings and anything typed are removed. Sentry gets the error, where it happened, and which release.
- **The browser pays nothing until there's an error.** Sentry's browser library is only downloaded when there's an error to send.
- **If the database is lost, we can get it back.** Every night a copy is made, locked with a key only the tech lead holds, and kept for 30 days. The drill proves a copy actually restores, and checks the money still adds up.
- **The schema changes without anyone noticing.** During a deploy the old version keeps running against the new schema for a few minutes. So we add the new thing first, keep both in step, and remove the old thing a release later.
- **Your data is yours.** Download everything as JSON, or a group as a spreadsheet. Delete your account, and you become "Former member" in your groups: you're gone, but everyone else's balances still add up.
- **The browser is told what the page may do.** The Content-Security-Policy says: talk only to this site and the real-time service, never be framed by another site, never post forms elsewhere.

## 2. Whiteboard version

```
 browser error ─► listener (always loaded, tiny)
                    └─► import("./browser")  ◄── 24 KB, only now
                          └─► POST /api/monitoring (same site: CSP allows it)
                                 ├─ only "event" items, ≤ 64 KB, 30/IP/hour
                                 ├─ scrub again, our DSN, not the browser's
                                 └─► Sentry ingest
 server error ─► onRequestError / log.error ─► JSON log line + Sentry (flush ≤ 2 s)

 nightly 02:30 PKT:  pg_dump (PG17) ─pipe─► age -r <public key> ─► artifact (30 days)
 drill:  download ─► age -d (private key, read-only mount) ─► empty PG17 ─► pg_restore
         ─► checks: balances sum to 0 · seqs gapless · splits add up ─► timings

 deploy:  build runs migrations ─► OLD code still live on NEW schema ─► promote
          so:  expand (new + old, kept in step) → switch (app uses new) → contract (next release)

 delete account (one transaction):
   hand over admin ─► revoke my invites ─► memberships → "Former member"
   ─► delete counters + codes naming my email ─► delete account (sessions cascade)
```

## 3. Invariants and the tests that prove them

| Invariant                                                                                     | Proved by                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A server error and a browser error both reach Sentry                                          | e2e `monitoring.spec.ts` (stand-in Sentry): "a server error reaches Sentry, scrubbed", "a browser error reaches Sentry through the app, scrubbed"                            |
| No user, cookie, query string, email, typed text or query parameter leaves in a report or log | `monitoring.test.ts` "what an error report may carry" (4 tests), "drops a failed query's parameters", "mask the message inside the stack"; e2e checks the received envelopes |
| The tunnel forwards only error reports, only to our project                                   | `monitoring.test.ts` "the monitoring tunnel" (4 tests); e2e "the tunnel passes on only error reports"                                                                        |
| The drill endpoint is off without its token                                                   | e2e "the drill is off without the token"                                                                                                                                     |
| The CSP blocks nothing the app needs, and does block other sites                              | e2e `security.spec.ts` "the policy blocks nothing the app needs" (with a positive control)                                                                                   |
| Every response has the hardening headers                                                      | `headers.test.ts`; e2e "sends the security headers"                                                                                                                          |
| Deleting an account leaves everyone's balances and history exactly as they were               | `account-deletion.test.ts` "leaves everyone's balances and history exactly as they were"                                                                                     |
| It removes the account, sessions, codes and counters that name the email                      | `account-deletion.test.ts` "removes the account, its sessions and email …"                                                                                                   |
| A group keeps an admin; your open invites stop working                                        | `account-deletion.test.ts` "hands admin …", "revokes invites …"                                                                                                              |
| Only your own account, and the app role still can't touch accounts directly                   | `account-deletion.test.ts` "only ever deletes …", "the app role still can't …"                                                                                               |
| Export: exact amounts, your share, no formula can run in a spreadsheet                        | `export.test.ts`; e2e `account.spec.ts`                                                                                                                                      |
| During the rollout, the old and new release share one rate-limit count                        | `rate-limit-hash.test.ts` "during the rollout, old and new releases share one count"                                                                                         |
| A backup restores, and the restored money adds up                                             | `pnpm backup:drill` (log in the restore runbook)                                                                                                                             |
| Analytics never carries ids or invite tokens                                                  | `analytics.test.ts`                                                                                                                                                          |

## 4. Trade-offs, and what was deliberately not done

- **Sentry's core library, not `@sentry/nextjs`.** The official Next SDK brings OpenTelemetry and a build plugin, costing cold-start time on every function, and we send only errors. The cost: about 100 lines of our own (a client subclass, a stack-line parser, a fetch transport) that the SDK would have handled.
- **The browser reporter loads on demand.** Zero cost on the first render. The cost: an error while offline isn't reported (the library can't be fetched). It reports again when the same bug happens online.
- **A tunnel instead of direct reports.** It keeps the CSP's connections to this site, scrubs whatever a modified browser sends, and reads the DSN at runtime. The cost: one function call per browser error.
- **`'unsafe-inline'` for scripts.** Measured, not assumed (SRI left 9 inline scripts). The alternative, nonces, would make every page dynamic.
- **Anonymize, not erase.** History other people rely on stays. Their text in shared groups stays too, and the account page says so before anyone deletes.
- **Backups in GitHub artifacts, encrypted.** Free, and automatic. The cost: 30 days at most, and GitHub is a single place; Neon's 6-hour window is the second.
- **A table-level expand, not a column rename.** The old key was the primary key, so a new table was cleaner than altering it in place. The pattern is the same: both exist, kept in step, the old one removed a release later.
- **Not done:** source maps in Sentry (needs a token in every build), a WAF (nothing free without a custom domain), a third-party penetration test.

## 5. Interview questions

**Q1. Why not just use `@sentry/nextjs`?**
It's the right default for most apps. Here, the server runs as Vercel functions with cold starts that already measured about 2.7 s after idle, and the SDK brings OpenTelemetry instrumentation for tracing we don't use. Sentry's core library has the client, the event builders and the transport. A small subclass sends errors with a V8 stack parser. The browser side uses Sentry's browser client, loaded only when there's an error. Both are tested, and the e2e test proves real envelopes arrive.

**Q2. How do you prove an alert works without spamming Sentry from CI?**
Split it at Sentry's door. In CI, the app is given a DSN that points at a small stand-in server, which records what arrives. The test throws on the server (a token-gated drill endpoint) and in the browser, then reads the stand-in: the error arrived, tagged, scrubbed. Everything past the door, Sentry grouping it and emailing the alert, is Sentry's job; that's the production drill, done by hand and logged with times.

**Q3. What can leak into an error report, and how did you stop it?**
The obvious ones are the user object, cookies, headers and request bodies, all dropped. The subtle ones: query strings (invite tokens, `next=`), breadcrumbs (clicked text, console output), local variables, and messages that quote input. The subtlest was found during this review: Drizzle's "Failed query" error message ends with the query's parameters, which are literally what someone typed. Those are now cut from the message and from the stack, which repeats the message. Emails and long digit runs are masked everywhere as a backstop.

**Q4. Why does the browser send errors through your own server?**
Three reasons. The CSP can say "connect only to this site". The browser can be modified, so the server checks and scrubs again, and refuses anything that isn't an error report (sessions, replays, attachments). And the DSN is read at runtime, so the same build works in CI with a stand-in and in production with the real project. It's rate limited per IP, so a crash loop can't burn the monthly quota.

**Q5. Your CSP has `'unsafe-inline'` for scripts. Isn't that pointless?**
It weakens one layer, not all of them. We checked whether it could go: Next's hash-based option still left 9 inline scripts, because each page's server data is streamed as inline scripts that change per request. Nonces would work, but force every page to render per request, losing the static shells. What remains: no framing, no plugins, no `<base>` hijacking, no forms to other sites, and no `fetch` to other sites. The main XSS defence is still React escaping all text, plus there being no `dangerouslySetInnerHTML` with user data.

**Q6. Walk me through deleting an account in a group where you owe money.**
The screen first shows "Flat 4B: you owe Rs 500", says it stays, and asks you to type "delete". The server action calls `app.delete_my_account()`, which in one transaction: makes the longest-standing member admin if you were the only one; revokes your open invites; turns your membership into "Former member" (no account, left); deletes sign-in codes and counters that name your email; deletes the account, and sessions go with it. The expense rows point at the membership, not the account, so the ledger is untouched and the balance still shows Rs 500 owed by "Former member". Then the browser wipes its copy and saved screens and reloads.

**Q7. Why expand-then-contract, concretely, on Vercel?**
Migrations run in the build, before the new deployment is promoted, so the live deployment runs old code against the new schema for a few minutes. Phones can run old JavaScript for longer. In M8 the app moved rate limits to a new function with hashed keys. Doing it in one step would have broken sign-in on the live deployment during every build. The local e2e run showed the reverse case: new code, old schema, "function does not exist", no sign-in code. So: expand (new table and function; the old one stays; a trigger copies its writes so both releases share one count; open windows backfilled), switch (the app uses the new one), contract next release.

**Q8. How do you know the backups work?**
Only by restoring one. The drill downloads the latest nightly file, decrypts it, restores into an empty Postgres 17, and checks what matters for money: every group's balances sum to zero, seqs are gapless, every expense's splits add up to its amount. It times each step. A backup job that "succeeded" but wrote an empty or unreadable file would fail the drill; the job itself also refuses suspiciously small files.

**Q9. The repo is public. Isn't storing database backups in its artifacts reckless?**
They're encrypted before they touch the disk: `pg_dump` pipes straight into `age` with a public key, so the runner never even holds a plain file. Anyone can download the artifact; nobody without the private key can read it. The private key never leaves the tech lead's machine; GitHub only has the public key. The database URL is a secret available only to the scheduled job on `main`, never to pull requests.

**Q10. What would you add with a budget?**
Source maps in Sentry (needs an auth token in the build), Sentry tracing for slow requests, longer backup retention in object storage, a WAF in front once there's a custom domain, and a third-party penetration test before handling anything beyond shared bills.
