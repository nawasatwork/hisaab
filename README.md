# Hisaab · حساب

Offline-first shared expenses for flatmates, friends, trips and families. Built for Pakistan: amounts in PKR as integer paisa, cash-heavy settling, unreliable 3G, cheap Android phones.

> **Status:** usable, in progress. Groups, expenses, settle up, live updates, offline use, and installing to the home screen work (M0–M7). Production readiness and real users come next. See [docs/PROGRESS.md](docs/PROGRESS.md).

## What this project sets out to prove

- **Correct when the network can't be trusted:** an append-only ledger, idempotent writes and a sync engine tested by a deterministic simulator.
- **The database enforces the rules too:** constraints, triggers and row-level security, not just application code.
- **Built for real users:** polished, accessible, fast on low-end phones.

Only measured numbers appear in this README. Limitations are listed as they're found.

## Stack

Next.js 16 (App Router, TypeScript strict) · PostgreSQL on Neon with Drizzle migrations and RLS · Tailwind CSS · Cloudflare Durable Objects for real-time nudges · Vitest, Playwright and Testcontainers · GitHub Actions. Everything runs on free tiers.

Why each piece: [Architecture Decision Records](docs/adr/README.md).

## How we know it's correct

| Claim                                                                         | Proof                                                                                                |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The app's database role cannot bypass row-level security                      | [`tests/integration/app-role.test.ts`](tests/integration/app-role.test.ts), on real Postgres         |
| No deployment can run the app with owner credentials                          | [`src/env.test.ts`](src/env.test.ts)                                                                 |
| Splits always add up to the total, to the paisa                               | property tests in [`src/domain/splits.test.ts`](src/domain/splits.test.ts)                           |
| Settle-up suggestions clear everyone in the fewest payments (up to 15 people) | property tests in [`src/domain/settle.test.ts`](src/domain/settle.test.ts)                           |
| The ledger can't be rewritten, even by the database owner                     | [`tests/integration/ledger.test.ts`](tests/integration/ledger.test.ts)                               |
| Offline phones converge with nothing lost or applied twice                    | the network simulator, [`src/sync/simulator.test.ts`](src/sync/simulator.test.ts)                    |
| The app opens with no signal, and an update never reloads an open form        | [`src/pwa/worker.test.ts`](src/pwa/worker.test.ts), [`tests/e2e/pwa.spec.ts`](tests/e2e/pwa.spec.ts) |

## Measured performance

On 3G with a slow phone's CPU: Lighthouse 0.18 with real throttling (regular 3G, 300 ms round trip, 700 kbps, CPU slowed 6x), on the production build running on the development laptop. Median of 3 runs, measured 2026-12-27. CI checks the same pages against [budgets](lighthouserc.cjs) on every PR; on GitHub's runners the busy group measured 3.3–3.5 s and 209–657 ms across two runs of the same code.

| Page                                 | Largest content shown | Blocking time | Layout shift | Script over the wire |
| ------------------------------------ | --------------------- | ------------- | ------------ | -------------------- |
| Home                                 | 3.0 s                 | 195 ms        | 0            | 195 KB               |
| Your groups (signed in)              | 3.2 s                 | 213 ms        | 0            | 222 KB               |
| A busy group: 6 people, 150 expenses | 3.6 s                 | 515 ms        | 0            | 238 KB               |

- The busy group's blocking time was 1,308 ms before M7's fixes. On the same laptop, main-thread work fell 44% and blocking time 56% ([ADR 0013](docs/adr/0013-pwa-and-performance.md)).
- Settle-up suggestions, worst case (15 people), in Chromium with the CPU slowed 6x: median 3.5 ms, max 15 ms over 50 runs.
- A change reaching another member's screen: median 73 ms over 15 samples, measured locally, so the real network isn't included.
- Production, from Pakistan: about 2.7 s for the first request after hours idle (free database waking up, 1 sample), then 0.4–0.6 s.

Not yet measured on a real phone. All numbers and how they were taken: [docs/PROGRESS.md](docs/PROGRESS.md#m7-done-when-checklist).

## Running locally

See [docs/SETUP.md](docs/SETUP.md).

## Docs

- [Progress](docs/PROGRESS.md)
- [ADRs](docs/adr/README.md)
- [Explain-back docs](docs/explain/README.md)
- [Notes on this Next.js version](docs/notes/next-version.md)

## Licence

[MIT](LICENSE)
