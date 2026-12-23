# Progress

_Last updated: 2026-12-23_

## Milestones

|     | Milestone                          | Status                                                                                                          |
| --- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| M0  | Foundations and decisions          | **Done**: [PR #1](https://github.com/nawasatwork/hisaab/pull/1) merged 2026-12-22; region fix in a follow-up PR |
| M1  | Design system and motion language  | **In review**: [PR #3](https://github.com/nawasatwork/hisaab/pull/3), `/design` awaiting tech-lead approval     |
| M2  | Auth, groups, invites (online)     | Not started                                                                                                     |
| M3  | Ledger: expenses, splits, balances | Not started                                                                                                     |
| M4  | Settle up and debt simplification  | Not started                                                                                                     |
| M5  | Real-time                          | Not started                                                                                                     |
| M6  | Offline-first sync engine          | Not started                                                                                                     |
| M7  | PWA and performance                | Not started                                                                                                     |
| M8  | Production readiness               | Not started                                                                                                     |
| M9  | Real users and presentation        | Not started                                                                                                     |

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
- [ ] Deployed and approved by the tech lead

Measured locally on the production build (Lighthouse 0.18 CLI, mobile, simulated throttling, median of 3 runs): `/` and `/design` both 100 for performance, accessibility, best practices and SEO. `/design`: LCP 758 ms, TBT 85 ms, CLS 0.010.

## Decisions

Made: see the [ADR index](adr/README.md). M1: direction C "Jaali" ([ADR 0006](adr/0006-design-direction.md)); native `<dialog>` + Motion for primitives. Project constraint: **strictly free**.

Region: Singapore for Vercel functions (pinned in `vercel.json`) and Neon. Based on a small measurement (see SETUP.md).

Pending (raised at the milestone that needs them):

- M2: auth library (Better Auth likely); members who haven't signed up yet ("ghost members"), yes or no
- M3: currency scope (one currency per group, PKR default, proposed)
- M6: conflict rule for concurrent edits of the same expense

## Known issues and notes

- **Region mismatch found in production (2026-12-23).** Functions ran in `iad1` (Washington) while Neon is in Singapore, so a warm `SELECT 1` took ~231 ms. The dashboard region setting hadn't taken effect, so the region is now pinned in `vercel.json`.
- **Cold start:** the first health check after idle measured 2,215 ms and 1,671 ms (Neon scale-to-zero plus function cold start; one sample each, before the region fix). To be measured properly in M7.
- `eslint-config-next@16.5` pulls in plugins whose peer ranges don't list ESLint 10 yet. Lint runs and passes; it's a warning only.
- Migrations run in the Vercel build. That's fine while the schema is small. Expand-then-contract practice comes in M8.
- Lighthouse in CI uses Lighthouse's default mobile throttling (simulated), not a 3G profile. A 3G/low-end CPU profile comes in M7.
- Neon integration env vars must have **no prefix** (a prefix renames `DATABASE_URL`). Noted in SETUP.md.
