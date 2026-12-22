# Architecture Decision Records

| #                                             | Decision                                                                   | Status   |
| --------------------------------------------- | -------------------------------------------------------------------------- | -------- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions as ADRs                                      | Accepted |
| [0002](0002-hosting-and-realtime.md)          | Vercel Hobby for the app; real-time nudges from Cloudflare Durable Objects | Accepted |
| [0003](0003-authentication.md)                | Google sign-in + email OTP through Gmail SMTP; users in our own DB         | Accepted |
| [0004](0004-postgres-provider.md)             | Neon Free Postgres; app role created by SQL, never by the console          | Accepted |
| [0005](0005-sync-model.md)                    | Own event log, durable outbox, gapless per-group sequence, pull by cursor  | Accepted |

| [0006](0006-design-direction.md) | Design direction "Jaali": calm, precise, mono amounts, lattice texture | Accepted |

Every option considered had to be **free** (a project constraint).
