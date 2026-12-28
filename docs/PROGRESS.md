# Progress

_Last updated: 2026-12-28_

## Milestones

|     | Milestone                          | Status                                                                                                                                                        |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | Foundations and decisions          | **Done**: [PR #1](https://github.com/nawasatwork/hisaab/pull/1) merged 2026-12-22; region fix in a follow-up PR                                               |
| M1  | Design system and motion language  | **Done**: [PR #3](https://github.com/nawasatwork/hisaab/pull/3) merged 2026-12-23                                                                             |
| M2  | Auth, groups, invites (online)     | **Done**: [PR #4](https://github.com/nawasatwork/hisaab/pull/4) merged 2026-12-23; email fix in PR #5                                                         |
| M3  | Ledger: expenses, splits, balances | **Done**: [PR #6](https://github.com/nawasatwork/hisaab/pull/6) reviewed, landed on main via [PR #7](https://github.com/nawasatwork/hisaab/pull/7) 2026-12-23 |
| M4  | Settle up and debt simplification  | **Done**: [PR #8](https://github.com/nawasatwork/hisaab/pull/8) merged 2026-12-23; stale-suggestion fix in a follow-up PR                                     |
| M5  | Real-time                          | **Done**: [PR #10](https://github.com/nawasatwork/hisaab/pull/10) merged 2026-12-24; connection fixes in a follow-up PR                                       |
| M6  | Offline-first sync engine          | **Done**: [PR #12](https://github.com/nawasatwork/hisaab/pull/12) merged 2026-12-26                                                                           |
| M7  | PWA and performance                | **Done**: [PR #13](https://github.com/nawasatwork/hisaab/pull/13) merged 2026-12-27                                                                           |
| M8  | Production readiness               | In review: branch `m8-production-readiness`                                                                                                                   |
| M9  | Real users and presentation        | Not started                                                                                                                                                   |

## Live

- App (production): https://hisaab-cyan-zeta.vercel.app ([health](https://hisaab-cyan-zeta.vercel.app/api/health))
- Real-time worker: https://hisaab-realtime.nawasatwork.workers.dev/health
- Preview deployments are behind Vercel Authentication (Standard Protection). Production is public.

## M0 "done when" checklist

- [x] Repo, strict TS, lint and format, env handling, README skeleton, this file
- [x] CI pipeline: quality, unit, integration (real Postgres), E2E, Lighthouse budget, all green
- [x] ADRs 0001–0005 written and approved (PR #1 merged by the tech lead)
- [x] App deployed. Vercel was connected after PR #1's last push, so the first deploy was production rather than a preview; previews run on every PR from now on. Production `/api/health` returns ok, and the E2E smoke suite passes against it.
- [x] Real-time worker deployed by `deploy-realtime.yml`; health ok

## M1 "done when" checklist

- [x] Three directions rendered, one chosen (Jaali, ADR 0006); the temporary `/directions` pages are removed and the reference renders are kept in `docs/design/`
- [x] Tokens for both themes, with a CI contrast test over every text pair
- [x] Motion language: three critically damped springs (tested), reduced motion = calmer
- [x] Components: button, input, sheet (drag to dismiss), dialog, list row (swipe actions), avatar stack, amount (rolling digits), toast, empty state, skeleton
- [x] `/design` shows all of them, with a theme switcher and a reduced-motion toggle
- [x] Component tests (Testing Library) and e2e a11y checks (axe in both themes, focus handling, no theme flash)
- [x] Deployed and approved by the tech lead

Measured locally on the production build (Lighthouse 0.18 CLI, mobile, simulated throttling, median of 3 runs): `/` and `/design` both 100 for performance, accessibility, best practices and SEO. `/design`: LCP 758 ms, TBT 85 ms, CLS 0.010.

## M2 "done when" checklist

- [x] Sign-in (email code; Google where configured), profile name, create group, invite by link (hashed, expiring, revocable, use-limited), join, leave, admin/member roles, ghost members
- [x] RLS on every table; the app connects as a non-owner role with the user id set per transaction
- [x] Rate limits on sign-in (per IP and per email) and on invite create, preview and redeem
- [x] Integration tests, as the real roles: a non-member gets zero rows from every table (46 integration tests in all)
- [x] Invite abuse tests: expired, revoked, used up, forged, and a race for the last use
- [x] Explain-back: [docs/explain/rls.md](explain/rls.md)
- [x] Env vars set up on Vercel, preview verified, PR merged
- [ ] Gmail sign-in emails on production: Gmail rejected the app password (535 EAUTH); credentials to be fixed by the tech lead. PR #5 makes such failures visible instead of saying "sent".

## M3 "done when" checklist

- [x] Add, edit and delete expenses; equal, shares, percentages and exact splits with a live preview and "left to assign"
- [x] Split maths: integer paisa, largest remainder with stable order; property tests (3,000 random cases per property) prove exact sums, the 1-paisa bound and zero-sum balances
- [x] Append-only ledger: versions, splits and events can't be updated or deleted, even by the owner; gapless per-group sequence
- [x] The database enforces integrity if the API is bypassed: exact sums, weights, 1-paisa fairness, membership (composite foreign keys), all checked at COMMIT
- [x] Double submit makes one expense (integration race test and e2e double-submit test)
- [x] Balances derived on read; expense history with who changed what
- [x] One currency per group, PKR by default, fixed once expenses exist
- [x] Explain-back: [splits.md](explain/splits.md), [ledger.md](explain/ledger.md)
- [x] Preview verified, PR approved and merged (tech lead)

Measured locally: 149 unit tests, 69 integration tests (23 for the ledger), 18 e2e tests on the production build, all passing.

## M4 "done when" checklist

- [x] Settle up: the fewest payments that clear the group, one tap to prefill a payment, partial amounts allowed
- [x] Debt simplification: exact minimum up to 15 people with non-zero balances (subset DP), greedy above; property tests prove it settles everyone, needs at most n − 1 payments, is never worse than greedy, and matches an exhaustive search
- [x] Payments are ledger history: append-only even for the owner, idempotent recording, edit and delete with versions, one gapless sequence with expenses
- [x] Balances include payments and still sum to zero; recording every suggestion settles a real group exactly (integration test)
- [x] "Remind on WhatsApp" link (wa.me, nothing sent automatically); an "all settled" moment
- [x] Explain-back: [debt-simplification.md](explain/debt-simplification.md)
- [x] Preview verified, PR approved (tech lead)
- [x] Follow-up: recording a stale suggestion is refused instead of paying twice

Measured locally after the follow-up: 162 unit tests, 86 integration tests (17 for payments), 20 e2e tests on the production build, all passing. Worst-case suggestion time at 15 people: median 0.79 ms over 50 runs (development laptop, Node 26; phones not yet measured, M7).

## M5 "done when" checklist

- [x] Changes from other members appear live, with new rows sliding in (calm motion: no movement) and a screen-reader notice
- [x] "Who's viewing": members with the group open, one entry per person
- [x] No duplicate or out-of-order application: refresh only on a newer seq, refreshes never overlap (property test)
- [x] Reconnect with exponential backoff and jitter; catch up once after reconnecting or when the tab returns
- [x] Two-browser e2e shows live updates; reconnect e2e catches up with each change exactly once (real service in `wrangler dev`)
- [x] Signed, short-lived passes; only active members can connect; the service never sees ledger data
- [x] Explain-back: [realtime.md](explain/realtime.md)
- [x] Secrets set (`REALTIME_SECRET` in GitHub and Vercel, `REALTIME_URL` in Vercel), worker deployed, PR approved (tech lead)
- [x] Checked in production on 2026-12-24 with two browsers: "who's viewing" and live expenses work; `/api/health?check=realtime` answers `ok`

Measured locally: 176 unit tests, 86 integration tests, 22 e2e tests on the production build, all passing; the two live e2e tests passed 8 of 8 repeated runs. Delivery latency (write → other screen) is not measured yet (M7).

## M6 "done when" checklist

- [x] Expenses and payments can be added, edited and deleted without a connection; they show at once, marked "Waiting to send", and count in balances
- [x] Sent automatically when the connection returns (online event, live nudge, backoff 1–30 s); forms wait up to 8 s, then say "Saved on this phone"
- [x] Pull by cursor (pages of 500 events), push in ordered batches of 50, protocol version with a "reload" answer for old clients
- [x] Conflict rule, first edit wins (tech lead): refused changes become cards (make my change again, delete anyway, record anyway, or dismiss), never counted in balances
- [x] Deterministic simulator: three phones, lost requests and replies, offline stretches; converges with nothing lost or doubled (300 schedules in CI, 5,000 locally). It found two bugs, both fixed
- [x] The device copy is wiped when another user signs in, and on sign-out (with a warning about unsent changes)
- [x] Live nudges pull only the changes; the 200-expense limit is gone once the device copy loads
- [x] Explain-back: [sync.md](explain/sync.md) (sync engine and conflicts)
- [x] Preview verified, PR approved and merged (tech lead)

Measured locally: 217 unit tests, 100 integration tests, 25 e2e tests on the production build (2 workers), all passing. A 5,000-schedule simulator run took about 9 s on the development laptop.

## M7 "done when" checklist

- [x] Installable: web manifest, icons drawn at build time (any, maskable, Apple), "Install app" in the account menu (Android prompt, iPhone steps)
- [x] Hand-written service worker (tech lead): saves the screens you've opened, opens them with no signal, "needs a connection" for the rest
- [x] Saved screens are forgotten on sign-out, when another user signs in, and when the server says you're not allowed (redirect, 401/403/404)
- [x] "New version available" with Refresh (tech lead): a new release waits, never reloads an open form
- [x] M6's leftover: e2e test that goes offline, adds, reloads, comes back online, and syncs
- [x] Measured on 3G with a 6x slower CPU, with real throttling; the busy group screen made faster (below)
- [x] Lighthouse budgets in CI on four pages, two signed in with a seeded busy group
- [x] Explain-back: [pwa.md](explain/pwa.md)
- [x] Measured numbers in the README; CI green
- [x] Preview verified on a phone (install, airplane-mode launch, update bar after a second deploy); PR approved (tech lead)

Measured locally: 256 unit tests, 100 integration tests, 29 e2e tests on the production build (2 workers), all passing.

**Lighthouse** (production build on the development laptop, Lighthouse 0.18, mobile, real throttling: regular 3G at 300 ms round trip and 700 kbps, CPU slowed 6x; median of 3 runs):

| Page                                | Score | LCP   | Blocking time | Layout shift | Script (over the wire) | Before the fixes      |
| ----------------------------------- | ----- | ----- | ------------- | ------------ | ---------------------- | --------------------- |
| Home                                | 0.87  | 3.0 s | 195 ms        | 0            | 195 KB                 | 0.78, 3.1 s, 415 ms   |
| Design                              | 0.77  | 3.5 s | 316 ms        | 0.01         | 220 KB                 | not measured          |
| Your groups                         | 0.84  | 3.2 s | 213 ms        | 0            | 222 KB                 | 0.69, 3.4 s, 568 ms   |
| Busy group (6 people, 150 expenses) | 0.68  | 3.6 s | 515 ms        | 0            | 238 KB                 | 0.55, 4.0 s, 1,308 ms |

**The same in CI** (GitHub's ubuntu runner, same settings, PR #13, median of 3), two runs of the same code:

| Page        | CI run 1: LCP, blocking | CI run 2: LCP, blocking |
| ----------- | ----------------------- | ----------------------- |
| Home        | 2.8 s, 84 ms            | 2.9 s, 180 ms           |
| Design      | 2.9 s, 88 ms            | 3.1 s, 285 ms           |
| Your groups | 2.8 s, 90 ms            | 2.9 s, 247 ms           |
| Busy group  | 3.3 s, 209 ms           | 3.5 s, 657 ms           |

Runners vary about 3x in blocking time. Budgets tightened to 4 s and 500 ms after run 1 failed run 2, so they're back at LCP ≤ 4.5 s and blocking ≤ 900 ms (plus layout shift ≤ 0.05, script ≤ 300 KB, accessibility ≥ 0.95). They still catch the busy group's 1,308 ms from before the fixes.

Accessibility was 1.0 on every page. Blocking time on the busy group varied between 473 and 829 ms across runs. Lighthouse's default simulated throttling had estimated the busy group's LCP at 7.9 s; real throttling measured 4.0 s on the same build, so CI uses real throttling (ADR 0013).

**What the fixes did** (same laptop, base and new builds interleaved, CPU slowed 6x, busy group, medians of 4): main-thread busy time 1,952 → 1,085 ms (−44%), blocking time 716 → 316 ms (−56%). Elements on the page 5,511 → 1,902. All browser script, uncompressed, 1,146 → 1,038 KB.

**Other measurements:**

- **Settle-up suggestions in a browser**, worst case 15 people, 50 runs each in Chromium: median 0.50 ms (p90 4.3 ms, max 6.3 ms) at normal speed; median 3.5 ms (p90 4.3 ms, max 15 ms) with the CPU slowed 6x. `pnpm perf:suggest`.
- **Live update delivery** (one person saves, the time until the other's screen shows it), local production build and local real-time service, 15 samples: median 73 ms, p90 78 ms, min 63 ms, max 86 ms. Local, so it leaves out the real network. `pnpm perf:live`.
- **Cold start in production**, from the development laptop in Pakistan: `/api/health` took 2.68 s on the first request after hours idle (1 sample), then 1.66 s, then 0.39–0.57 s warm (4 samples). The database query inside the function took 2 ms. The static home page: 0.30–0.85 s to first byte.

## M8 "done when" checklist

- [x] Sentry (free plan): server errors and browser errors, scrubbed, the browser reporter loaded only when there's an error; error screens (there were none)
- [x] Structured logs (one JSON line per event); health check reports release and database
- [x] Vercel Web Analytics, cookieless, without ids or invite tokens (tech lead)
- [x] Security review with findings fixed: [security.md](security.md) (8 findings fixed, 4 accepted with reasons)
- [x] Headers and a Content-Security-Policy that keeps static pages static (tech lead); e2e fails on any violation
- [x] Error alert fires end to end in a test: server and browser errors arrive at a stand-in Sentry in CI (`monitoring.spec.ts`)
- [x] Data export (JSON, and CSV per group) and account deletion that anonymizes (tech lead)
- [x] Expand-then-contract with one real example: hashed rate-limit keys ([runbook](runbooks/expand-contract.md)); expand in this release
- [x] Nightly encrypted backups (tech lead) and a restore drill script; self-test restore OK in 13.4 s
- [x] Explain-back: [production.md](explain/production.md)
- [ ] Tech lead setup: Sentry project and alert, `SENTRY_DSN` and `ERROR_DRILL_TOKEN` in Vercel, backup key pair, `BACKUP_DATABASE_URL` secret and `BACKUP_AGE_RECIPIENT` variable, Web Analytics on
- [ ] Production error alert drill, with times ([runbook](runbooks/error-alert-drill.md))
- [ ] Restore drill on a real nightly backup, with times ([runbook](runbooks/restore.md))
- [ ] Contract step (migration 0014) in a follow-up PR once this release is live
- [ ] CI green, preview verified, PR approved (tech lead)

Measured locally: 286 unit tests, 111 integration tests, 37 e2e tests on the production build (2 workers), all passing. Restore drill self-test (local data, 359 KB encrypted): decrypt 1.8 s, start Postgres 3.4 s, restore 0.8 s, checks 1.1 s, 13.4 s in all including making a key and dumping. The browser's Sentry chunk, fetched only on an error: 24 KB compressed.

## Decisions

Made: see the [ADR index](adr/README.md). M1: direction C "Jaali" ([ADR 0006](adr/0006-design-direction.md)); native `<dialog>` + Motion for primitives. M2: Better Auth in its own schema and role ([ADR 0007](adr/0007-auth-library-and-sessions.md)); RLS reads, checked functions for writes, claimable ghost members, rate limits in Postgres ([ADR 0008](adr/0008-authorization-model.md)). M3: one currency per group (PKR default), largest remainder with stable order, any active member may edit or delete with full history ([ADR 0009](adr/0009-ledger-and-splits.md)). M4: optimal suggestions with a greedy fallback, any member records payments instantly, WhatsApp reminder links ([ADR 0010](adr/0010-settle-up.md)). M5: refresh the page data on a nudge, show who's viewing ([ADR 0011](adr/0011-live-updates.md)). M6: first edit wins; offline while the app is open, opening offline in M7 ([ADR 0012](adr/0012-offline-sync.md)). M7: hand-written service worker, screens you've opened open offline, update bar with Refresh ([ADR 0013](adr/0013-pwa-and-performance.md)). M8: account deletion anonymizes, encrypted nightly backups in GitHub, a CSP that keeps static pages static, Vercel Web Analytics ([ADR 0014](adr/0014-production-readiness.md)). Project constraint: **strictly free**.

Region: Singapore for Vercel functions (pinned in `vercel.json`) and Neon. Based on a small measurement (see SETUP.md).

Pending (raised at the milestone that needs them): none yet for M9.

## Known issues and notes

- **Streamed pages answer 200 even for "not found".** With partial prerendering the static shell is sent before the streamed part runs `notFound()`. The page content is correct ("Nothing here"), and that is what protects the information. Revisit if a real 404 status matters for some route.
- **Google sign-in works on production only.** Preview URLs change per branch and can't be registered as OAuth redirect URIs; previews offer email codes.

- **Region mismatch found in production (2026-12-23).** Functions ran in `iad1` (Washington) while Neon is in Singapore, so a warm `SELECT 1` took ~231 ms. The dashboard region setting hadn't taken effect, so the region is now pinned in `vercel.json`.
- **Cold start:** the first request after idle takes about 2–3 s (Neon scale-to-zero plus function cold start; measured in M7, see above). The offline timeout (6 s) leaves room for it.
- `eslint-config-next@16.5` pulls in plugins whose peer ranges don't list ESLint 10 yet. Lint runs and passes; it's a warning only.
- **Times are shown in Pakistan time** (Asia/Karachi) on the expense history, so server and browser render the same text. Revisit if Hisaab gets users elsewhere.
- **Fixed in M6: the group screen listed only the latest 200 expenses.** Since M7 the screen shows the latest 50 with "Show earlier"; the device copy has everything, and balances count everything.
- **Fixed: two people recording the same suggestion at once made two payments.** Recording from a suggestion now refuses if the ledger moved on, and shows fresh suggestions (ADR 0010, decision 4).
- **Local e2e can stall under 4 parallel workers on a busy machine** (seen 2026-12-24 after a sleep and Docker restart, on `main` too): sign-in requests stop answering and tests time out. With `--workers=2` all pass, and CI passes. Likely the small connection pools (app 3, auth 2) in one local `next start` serving every worker; not measured yet (M8).
- **The CSP allows inline scripts** (Next's per-request inline data can't be hashed; nonces would make every page dynamic). Everything else is locked down; see security.md.
- **A removed member's open socket keeps hearing "seq moved" and names for up to ~5 minutes** (until their pass expires and the room next broadcasts). No ledger data is ever sent; their page reads fail at once (RLS).
- **Flaky e2e fixed:** the invite "1 of 5 used" lookup in `groups.spec.ts` sometimes matched a hidden copy of the previous screen; it's now scoped to `main`. The same fix was applied to "Ayesha invited you" in M5.
- **Stacked PRs:** #6 merged into #5's branch instead of `main` because head branches aren't deleted on merge; it landed via #7. PRs are no longer stacked.
- **Migrations run in the Vercel build, while the previous deployment still serves traffic.** Every migration must keep the live release working: expand, switch, contract a release later ([runbook](runbooks/expand-contract.md)).
- **Neon's free plan allows 10 branches,** and each PR preview makes one. PR #12's preview failed with "Branch limit reached" until old branches were deleted by hand. Delete old preview branches every few PRs.
- **An expired session leaves saved screens on the phone** until the next online visit (a redirect forgets them) or someone signs in. They're the same person's data.
- **"Show earlier" has no e2e test** (seeding 51 expenses through the screen would make the suite slow); the list it shows comes from the same tested state as before.
- Neon integration env vars must have **no prefix** (a prefix renames `DATABASE_URL`). Noted in SETUP.md.
- **Offline, only screens you've opened before open** (M7, tech lead's choice). Expense details, settings and invites say "This screen needs a connection"; tapping a row offline opens the editor on the device copy.
- **Fixed in M6: every new database connection logged a pg deprecation warning about `sslmode=require`.** The app now spells out `verify-full`, which is what node-postgres already did.
