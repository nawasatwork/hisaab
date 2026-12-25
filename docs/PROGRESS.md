# Progress

_Last updated: 2026-12-25_

## Milestones

|     | Milestone                          | Status                                                                                                                                                        |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | Foundations and decisions          | **Done**: [PR #1](https://github.com/nawasatwork/hisaab/pull/1) merged 2026-12-22; region fix in a follow-up PR                                               |
| M1  | Design system and motion language  | **Done**: [PR #3](https://github.com/nawasatwork/hisaab/pull/3) merged 2026-12-23                                                                             |
| M2  | Auth, groups, invites (online)     | **Done**: [PR #4](https://github.com/nawasatwork/hisaab/pull/4) merged 2026-12-23; email fix in PR #5                                                         |
| M3  | Ledger: expenses, splits, balances | **Done**: [PR #6](https://github.com/nawasatwork/hisaab/pull/6) reviewed, landed on main via [PR #7](https://github.com/nawasatwork/hisaab/pull/7) 2026-12-23 |
| M4  | Settle up and debt simplification  | **Done**: [PR #8](https://github.com/nawasatwork/hisaab/pull/8) merged 2026-12-23; stale-suggestion fix in a follow-up PR                                     |
| M5  | Real-time                          | **Done**: [PR #10](https://github.com/nawasatwork/hisaab/pull/10) merged 2026-12-24; connection fixes in a follow-up PR                                       |
| M6  | Offline-first sync engine          | In review: branch `m6-offline-sync`                                                                                                                           |
| M7  | PWA and performance                | Not started                                                                                                                                                   |
| M8  | Production readiness               | Not started                                                                                                                                                   |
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
- [ ] Preview verified, PR approved (tech lead)

Measured locally: 217 unit tests, 100 integration tests, 25 e2e tests on the production build (2 workers), all passing. A 5,000-schedule simulator run took about 9 s on the development laptop.

## Decisions

Made: see the [ADR index](adr/README.md). M1: direction C "Jaali" ([ADR 0006](adr/0006-design-direction.md)); native `<dialog>` + Motion for primitives. M2: Better Auth in its own schema and role ([ADR 0007](adr/0007-auth-library-and-sessions.md)); RLS reads, checked functions for writes, claimable ghost members, rate limits in Postgres ([ADR 0008](adr/0008-authorization-model.md)). M3: one currency per group (PKR default), largest remainder with stable order, any active member may edit or delete with full history ([ADR 0009](adr/0009-ledger-and-splits.md)). M4: optimal suggestions with a greedy fallback, any member records payments instantly, WhatsApp reminder links ([ADR 0010](adr/0010-settle-up.md)). M5: refresh the page data on a nudge, show who's viewing ([ADR 0011](adr/0011-live-updates.md)). M6: first edit wins; offline while the app is open, opening offline in M7 ([ADR 0012](adr/0012-offline-sync.md)). Project constraint: **strictly free**.

Region: Singapore for Vercel functions (pinned in `vercel.json`) and Neon. Based on a small measurement (see SETUP.md).

Pending (raised at the milestone that needs them): none yet for M7.

## Known issues and notes

- **Streamed pages answer 200 even for "not found".** With partial prerendering the static shell is sent before the streamed part runs `notFound()`. The page content is correct ("Nothing here"), and that is what protects the information. Revisit if a real 404 status matters for some route.
- **Google sign-in works on production only.** Preview URLs change per branch and can't be registered as OAuth redirect URIs; previews offer email codes.

- **Region mismatch found in production (2026-12-23).** Functions ran in `iad1` (Washington) while Neon is in Singapore, so a warm `SELECT 1` took ~231 ms. The dashboard region setting hadn't taken effect, so the region is now pinned in `vercel.json`.
- **Cold start:** the first health check after idle measured 2,215 ms and 1,671 ms (Neon scale-to-zero plus function cold start; one sample each, before the region fix). To be measured properly in M7.
- `eslint-config-next@16.5` pulls in plugins whose peer ranges don't list ESLint 10 yet. Lint runs and passes; it's a warning only.
- **Times are shown in Pakistan time** (Asia/Karachi) on the expense history, so server and browser render the same text. Revisit if Hisaab gets users elsewhere.
- **Fixed in M6: the group screen listed only the latest 200 expenses.** The first render still does; the device copy, which takes over within a moment, has everything.
- **Fixed: two people recording the same suggestion at once made two payments.** Recording from a suggestion now refuses if the ledger moved on, and shows fresh suggestions (ADR 0010, decision 4).
- **Local e2e can stall under 4 parallel workers on a busy machine** (seen 2026-12-24 after a sleep and Docker restart, on `main` too): sign-in requests stop answering and tests time out. With `--workers=2` all pass, and CI passes. Likely the small connection pools (app 3, auth 2) in one local `next start` serving every worker; to be measured in M7.
- **No Content-Security-Policy yet.** When M8 adds security headers, `connect-src` must allow the real-time service's `wss://` origin.
- **A removed member's open socket keeps hearing "seq moved" and names for up to ~5 minutes** (until their pass expires and the room next broadcasts). No ledger data is ever sent; their page reads fail at once (RLS).
- **Flaky e2e fixed:** the invite "1 of 5 used" lookup in `groups.spec.ts` sometimes matched a hidden copy of the previous screen; it's now scoped to `main`. The same fix was applied to "Ayesha invited you" in M5.
- **Stacked PRs:** #6 merged into #5's branch instead of `main` because head branches aren't deleted on merge; it landed via #7. PRs are no longer stacked.
- Migrations run in the Vercel build. That's fine while the schema is small. Expand-then-contract practice comes in M8.
- Lighthouse in CI uses Lighthouse's default mobile throttling (simulated), not a 3G profile. A 3G/low-end CPU profile comes in M7.
- Neon integration env vars must have **no prefix** (a prefix renames `DATABASE_URL`). Noted in SETUP.md.
- **Offline, detail pages and navigation don't work** (they're server pages; tapping a row offline opens the editor on the device copy instead). The M7 app shell addresses opening and moving around offline.
- **Fixed in M6: every new database connection logged a pg deprecation warning about `sslmode=require`.** The app now spells out `verify-full`, which is what node-postgres already did.
