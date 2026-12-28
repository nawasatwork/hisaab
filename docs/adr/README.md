# Architecture Decision Records

| #                                             | Decision                                                                                         | Status   |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions as ADRs                                                            | Accepted |
| [0002](0002-hosting-and-realtime.md)          | Vercel Hobby for the app; real-time nudges from Cloudflare Durable Objects                       | Accepted |
| [0003](0003-authentication.md)                | Google sign-in + email OTP through Gmail SMTP; users in our own DB                               | Accepted |
| [0004](0004-postgres-provider.md)             | Neon Free Postgres; app role created by SQL, never by the console                                | Accepted |
| [0005](0005-sync-model.md)                    | Own event log, durable outbox, gapless per-group sequence, pull by cursor                        | Accepted |
| [0006](0006-design-direction.md)              | Design direction "Jaali": calm, precise, mono amounts, lattice texture                           | Accepted |
| [0007](0007-auth-library-and-sessions.md)     | Better Auth in its own `auth` schema and `hisaab_auth` role                                      | Accepted |
| [0008](0008-authorization-model.md)           | RLS for reads, checked definer functions for writes, ghost members, hashed invites               | Accepted |
| [0009](0009-ledger-and-splits.md)             | Append-only expense versions, exact largest-remainder splits, derived balances                   | Accepted |
| [0010](0010-settle-up.md)                     | Payments in the ledger, optimal settle-up suggestions, WhatsApp reminder links                   | Accepted |
| [0011](0011-live-updates.md)                  | Live updates: signed nudges, page refresh on change, presence                                    | Accepted |
| [0012](0012-offline-sync.md)                  | Offline sync: device copy, outbox, push then pull, first edit wins                               | Accepted |
| [0013](0013-pwa-and-performance.md)           | Hand-written service worker, saved screens, update bar; measured on 3G + slow CPU                | Accepted |
| [0014](0014-production-readiness.md)          | Sentry via a tunnel, JSON logs, static-page CSP, encrypted nightly backups, anonymizing deletion | Accepted |

Every option considered had to be **free** (a project constraint).
