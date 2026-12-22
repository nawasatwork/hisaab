# Progress

_Last updated: 2026-12-22_

## Milestones

|     | Milestone                          | Status                                                                                                                                      |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| M0  | Foundations and decisions          | **In review**: [PR #1](https://github.com/nawasatwork/hisaab/pull/1). CI green. Waiting on preview deploy (needs account setup, see below). |
| M1  | Design system and motion language  | Not started                                                                                                                                 |
| M2  | Auth, groups, invites (online)     | Not started                                                                                                                                 |
| M3  | Ledger: expenses, splits, balances | Not started                                                                                                                                 |
| M4  | Settle up and debt simplification  | Not started                                                                                                                                 |
| M5  | Real-time                          | Not started                                                                                                                                 |
| M6  | Offline-first sync engine          | Not started                                                                                                                                 |
| M7  | PWA and performance                | Not started                                                                                                                                 |
| M8  | Production readiness               | Not started                                                                                                                                 |
| M9  | Real users and presentation        | Not started                                                                                                                                 |

## M0 "done when" checklist

- [x] Repo, strict TS, lint and format, env handling, README skeleton, this file
- [x] CI pipeline: quality, unit, integration (real Postgres), E2E, Lighthouse budget, all green on PR #1
- [x] ADRs 0001–0005 written (decisions made by the tech lead on 2026-12-22)
- [ ] ADRs approved on PR review
- [ ] Empty app deployed to a preview URL: needs Vercel + Neon connected (`docs/SETUP.md` §1)
- [ ] Real-time worker deployed: needs Cloudflare secrets (`docs/SETUP.md` §2)

## Decisions

Made: see the [ADR index](adr/README.md). Project constraint: **strictly free**.

Region: Singapore for both Vercel and Neon, based on a small measurement (see SETUP.md).

Pending (raised at the milestone that needs them):

- M1: design direction (2–3 rendered options)
- M2: auth library (Better Auth likely); members who haven't signed up yet ("ghost members"), yes or no
- M3: currency scope (one currency per group, PKR default, proposed)
- M6: conflict rule for concurrent edits of the same expense

## Known issues and notes

- `eslint-config-next@16.5` pulls in plugins whose peer ranges don't list ESLint 10 yet. Lint runs and passes; it's a warning only.
- Migrations run in the Vercel build. That's fine while the schema is small. Expand-then-contract practice comes in M8.
- Lighthouse in CI uses Lighthouse's default mobile throttling (simulated), not a 3G profile. A 3G/low-end CPU profile comes in M7.
