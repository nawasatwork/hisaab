# ADR 0011: Live updates: nudges, page refresh, presence

- Status: Accepted (chosen by tech lead, 2026-12-23)
- Date: 2026-12-23
- Builds on: [0002 Hosting and real-time](0002-hosting-and-realtime.md), [0005 Sync model](0005-sync-model.md)
- Explain-back: [realtime.md](../explain/realtime.md)

## Context

M5: changes from other members appear live with a smooth entrance, plus "who's viewing" if cheap. Reconnecting must not apply anything twice or out of order. ADR 0002 already fixed the shape: one Cloudflare Durable Object per group, and the socket carries only nudges (`{ seq }`), never ledger data. Two questions were left for M5: how a screen fetches the new data before M6's sync exists, and whether to show presence.

## Decisions (made by the tech lead)

1. **On a nudge, the screen re-reads its server data (`router.refresh()`).** The rejected alternative was building M6's "changes after seq N" feed now and applying changes in the browser. Refresh reuses the reads that are already tested and can't apply a change twice, because it applies nothing: it re-reads. M6 replaces it with its own sync.
2. **Presence: show who else has the group open,** visible only to members. The room already knows its sockets, so it costs one small broadcast when someone arrives or leaves. Nothing is stored.

## Design

- **Publishing.** Every write that changes a group screen announces it after the response is sent (`after()` from `next/server`):
  - Ledger writes (expenses, payments) send `kind: "ledger"` with the group's latest seq. (Since M6 they all go through the sync push, which sends one nudge per batch; see ADR 0012.)
  - Member and invite changes (join, leave, add, rename, roles, invites) send `kind: "members"`.
  - The POST to the service is signed (a "publish" pass, 60 s) and has a 3 s timeout. Failures are logged, never thrown.
- **Passes** (`src/lib/realtime/token.ts`): `base64url(claims).base64url(HMAC-SHA-256)` with a secret shared by the app and the service (`REALTIME_SECRET`). The purpose (`connect` or `publish`) is signed inside the claims. Web Crypto only, so the same file runs in Node and in workerd.
- **Connecting.** The browser asks a server action (`liveTicket`) for a 5-minute connect pass. It's given only to active members, and the action is rate limited to 120 per user per hour. The browser opens `wss://…/connect?pass=…`: browsers can't set headers on a WebSocket, and the pass is short-lived and only lets you hear seq numbers and names.
  - While connected, it renews the pass every 4 minutes over the socket.
  - When the room broadcasts, it closes any socket whose pass has run out (code 4001). So someone removed from a group stops hearing about it within 5 minutes.
- **The room** (Durable Object, hibernation API):
  - Each socket's member, name, group and pass expiry live in its attachment, which survives hibernation.
  - Pings are answered by `setWebSocketAutoResponse`, without waking the room.
  - It stores the last announced ledger seq and sends it to each newcomer, so a change made between the page loading and the socket opening isn't missed.
- **The browser** (`use-live-group.ts`, rules in `client-logic.ts`):
  - **Ledger nudges** refresh only if their seq is newer than the seq the screen was rendered from. That makes duplicated, late or out-of-order nudges no-ops, and skips your own changes.
  - **Member nudges** always refresh: they have no seq, and they're rare.
  - **Refreshes never overlap.** A nudge during a refresh queues exactly one more, so screens move forward in order.
  - **After a reconnect,** or when the tab or network returns while disconnected, the screen re-reads once: nudges sent meanwhile were lost by design.
  - **Reconnects** back off exponentially with equal jitter, from about 1 s up to 30 s. They reuse the pass while it has more than a minute left, and stop after 8 failed attempts until the tab or network comes back. Added after production showed a failing connection asking for a new pass, a database call, on every retry until the rate limit stopped it.
- **Checking the setup.** `GET /api/health?check=realtime` answers `ok`, `secret-mismatch`, `service-not-configured`, `unreachable` or `off`. It does this with one signed request to an empty room and never reveals the URL or the secret. The service logs why it refuses a pass, never the pass itself.
- **Entrance.** Rows that weren't in the list when it first appeared slide and fade in (`ListRow enter`). Balances already roll. A polite live region says "Updated with the latest changes". With calm motion, rows appear without the movement.

## Consequences

- **Free-plan cost** (checked 2026-12-24 against Cloudflare's [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)): the free plan allows 100,000 requests and 13,000 GB-s per day.
  - Opening a socket is 1 request. Incoming messages count at 20:1.
  - Auto-answered pings add no duration. Counted conservatively as requests, they cost 6 per open tab per hour, so the daily cap covers about 16,000 tab-hours.
  - Announcements are one request each, and a group makes a few dozen a day.
  - Idle rooms hibernate and accrue no duration.
- **Correctness never depends on the socket.** A lost nudge delays an update until the next nudge, reconnect or tab return. That's the ADR 0002 property, and the reconnect e2e test exercises it.
- **A refresh re-reads the whole group screen.** That's fine for small groups. Replaced in M6 by the incremental pull for ledger nudges (ADR 0012).
- **Previews use the same service as production.** Rooms are keyed by group id, and preview databases have their own groups, so they don't mix. Only the secret is shared.
- **Without `REALTIME_URL` and `REALTIME_SECRET`,** live updates are off and the app behaves exactly as before.
