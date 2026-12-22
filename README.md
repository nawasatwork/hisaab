# Hisaab · حساب

Offline-first shared expenses for flatmates, friends, trips and families. Built for Pakistan: amounts in PKR as integer paisa, cash-heavy settling, unreliable 3G, cheap Android phones.

> **Status:** foundations (M0). Nothing usable yet. See [docs/PROGRESS.md](docs/PROGRESS.md).

## What this project sets out to prove

- **Correct when the network can't be trusted:** an append-only ledger, idempotent writes and a sync engine tested by a deterministic simulator.
- **The database enforces the rules too:** constraints, triggers and row-level security, not just application code.
- **Built for real users:** polished, accessible, fast on low-end phones.

Only measured numbers appear in this README. Limitations are listed as they're found.

## Stack

Next.js 16 (App Router, TypeScript strict) · PostgreSQL on Neon with Drizzle migrations and RLS · Tailwind CSS · Cloudflare Durable Objects for real-time nudges · Vitest, Playwright and Testcontainers · GitHub Actions. Everything runs on free tiers.

Why each piece: [Architecture Decision Records](docs/adr/README.md).

## How we know it's correct

| Claim                                                    | Proof                                                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| The app's database role cannot bypass row-level security | [`tests/integration/app-role.test.ts`](tests/integration/app-role.test.ts), on real Postgres |
| No deployment can run the app with owner credentials     | [`src/env.test.ts`](src/env.test.ts)                                                         |

Coming next: split-sum property tests (M3), simplification invariants (M4), the sync simulator (M6).

## Running locally

See [docs/SETUP.md](docs/SETUP.md).

## Docs

- [Progress](docs/PROGRESS.md)
- [ADRs](docs/adr/README.md)
- [Explain-back docs](docs/explain/README.md)
- [Notes on this Next.js version](docs/notes/next-version.md)

## Licence

[MIT](LICENSE)
