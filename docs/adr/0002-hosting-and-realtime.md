# ADR 0002: Hosting and real-time: Vercel Hobby + Cloudflare Durable Objects for nudges

- Status: Accepted (chosen by tech lead, 2026-12-22)
- Date: 2026-12-22
- Related: [0004 Postgres provider](0004-postgres-provider.md), [0005 Sync model](0005-sync-model.md)

## Context

- **Strictly free.** No paid plans, no cards charged, no paid domain.
- Users are in Pakistan, often on 3G, and the app must feel instant.
- M5 needs live updates between group members. M6 needs offline sync. The portfolio must show we understand real-time, not just that we can call a vendor SDK.
- Every PR needs a preview URL (M0 "done when").

## Options

|     | Option                                                                                         | For                                                                   | Against                                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A   | **Vercel Hobby (Next) + Neon + our own nudge service on Cloudflare Workers / Durable Objects** | All free. Preview URL per PR. Real-time code is ours and explainable. | Two deploy targets. Vercel functions can't hold WebSockets, so real-time lives in a second service. Vercel Hobby is non-commercial only.                                 |
| B   | Supabase for everything (DB + Auth + Realtime)                                                 | Fastest to build. One vendor.                                         | The free project pauses after a period of inactivity, which is bad for groups that use the app weekly. Hides the sync and real-time work we want to prove. Auth lock-in. |
| C   | Render free web service + Neon, our own WebSocket + LISTEN/NOTIFY                              | One long-running Node server, the classic design.                     | The free instance sleeps when idle, so cold starts take tens of seconds on 3G. No free preview environments.                                                             |
| D   | Oracle Cloud Always-Free VM                                                                    | A real free server; run everything ourselves.                         | Signup needs a card. Free capacity is often unavailable. Backups, TLS and patching are on us.                                                                            |

Fly.io and Railway were excluded: neither has a free tier for new accounts.

## Decision

**Option A.**

- The **Next app** runs on Vercel Hobby, deployed by Vercel's Git integration: production from `main`, a preview per PR.
- **Real-time** runs in `realtime/`: a Cloudflare Worker with **one Durable Object per group** holding that group's WebSockets (hibernation API, so idle sockets cost nothing).
- **The socket only carries nudges**, never data: `{ group, latestSeq }`. After a ledger write commits, the app's API POSTs a nudge to the Worker (Next's `after()` keeps the response from waiting). Clients that receive one pull changes through the same sync endpoint M6 uses.

### Why nudges, not data

1. **One path for correctness.** Ordering and de-duplication come from the server's per-group sequence numbers (ADR 0005), not from socket delivery. Real-time and offline sync share one code path and one set of tests.
2. **A lost nudge is harmless.** Clients also pull on reconnect, on tab focus and on a slow interval. Correctness never depends on the socket, which makes the M5 reconnect test straightforward.
3. **No data leaves through a second door.** The Worker never sees ledger contents, so it needs no row-level security of its own. It only checks that a socket's user may hear about that group (signed short-lived token, M5).

## Consequences

**Free-tier limits** (checked 2026-12-22, re-check before launch):

- **Vercel Hobby:** non-commercial personal use only. About 1M function invocations a month are included. If a Hobby team goes over its included usage, Vercel can pause it. If Hisaab ever earns money, it must move to a paid plan or another host.
- **Cloudflare Workers Free:** Durable Objects are on the free plan (since April 2025) but must be SQLite-backed, hence `new_sqlite_classes`. There are daily request and duration caps that reset at 00:00 UTC; past a cap, further operations of that type fail. 1 GB per object and 5 GB total storage, both irrelevant because we store nothing.
- **Regions:** Vercel functions and Neon must sit in the same region, or every query pays a cross-region round trip. Not yet chosen: to be decided by measuring round-trip time from a Pakistani connection (Singapore and Mumbai are the candidates). The decision will be recorded in PROGRESS.md.

**Other consequences**

- Two deploy pipelines: Vercel (automatic) and `.github/workflows/deploy-realtime.yml`.
- No `LISTEN/NOTIFY`: serverless functions can't hold a listening connection. The publish step is an explicit HTTP call after commit. If that call fails, a nudge is lost, and the design above already tolerates that.
- Cold starts: Vercel functions and Neon compute (scale-to-zero after 5 minutes idle) both add latency to the first request after a quiet spell. The offline-first client (M6) hides most of it because the UI reads from IndexedDB. M7 measures it honestly.

## Sources

- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby) and [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines)
- [Durable Objects free tier changelog](https://developers.cloudflare.com/changelog/2025-04-07-durable-objects-free-tier) and [limits](https://developers.cloudflare.com/durable-objects/platform/limits)
