# Real-time nudges

Milestone M5. Decision records: [ADR 0002](../adr/0002-hosting-and-realtime.md) (the shape), [ADR 0011](../adr/0011-live-updates.md) (M5's choices).

Code:

- `realtime/src/index.ts`: the Worker and the per-group room.
- `src/lib/realtime/`: passes, messages and the browser's rules, all pure and shared.
- `src/server/realtime.ts`: announcing changes.
- `src/server/live-actions.ts`: handing out passes.
- `src/app/groups/[groupId]/use-live-group.ts`: the browser side.

## 1. In plain words

When Ayesha adds an expense, Bilal's open screen should show it without a reload.

- **A doorbell, not a parcel.** The real-time service never carries money data. It only rings: "group X changed, its latest number is 42". Bilal's screen then asks the app for the group again, through the same checked reads as a normal page load. The service needs no access to the database and can't leak a ledger it never sees.
- **One room per group.** Each group gets its own small Cloudflare Durable Object holding the open connections. A quiet room sleeps and costs nothing, and keep-alive pings are answered without waking it.
- **A pass to get in.** To connect, the browser asks the app for a pass that lasts 5 minutes, which the app gives only to members of that group. While connected, the browser renews it every 4 minutes. Someone removed from a group can't renew, and their connection is closed at the room's next broadcast after the pass runs out.
- **Numbers make it safe.** Every ledger change has a number in one gapless sequence per group. The screen remembers the number it was drawn from and ignores rings that aren't newer. Two rings for the same change, a late ring, or rings in the wrong order change nothing.
- **Losing a ring is fine.** If the connection drops, rings are lost. When it comes back, the screen re-reads once and catches up. When the tab returns while disconnected, it does the same.
- **Who's viewing.** The room knows who is connected, so it tells everyone "Bilal is viewing" when people come and go. Two tabs count once. Nothing is stored.

## 2. Whiteboard version

```
 Ayesha's browser          app (Vercel)                 room for group G (Cloudflare)      Bilal's browser
      |  add expense  ───►  write + commit (seq 42)
      |  ◄── page with seq 42
      |                    after(): POST /publish ─────►  store lastSeq=42
      |                      {kind:ledger, seq:42}        broadcast ──────────────────────►  42 > 41?  yes
      |                      signed "publish" pass                                           router.refresh()
      |                                                                                      ◄── page with seq 42
      |                                                                                      new row slides in

 Bilal connects:   liveTicket(G) ──► member? sign "connect" pass (5 min)
                   wss://…/connect?pass=…  ──► room: attachment {member, name, exp}
                   room ──► {changed, seq: lastSeq}   (catch a change made while connecting)
                   room ──► {presence: [Ayesha, Bilal]} to everyone

 Rules in the browser:
   ledger nudge:   refresh  iff  nudge.seq > rendered seq
   members nudge:  refresh       (no seq; rare)
   refresh running? queue ONE more, never overlap   → screens only move forward
   reconnect / tab back while disconnected → refresh once
   retry delay(n) = step/2 + random·step/2,  step = min(30 s, 1 s · 2ⁿ)
```

## 3. Invariants and the tests that prove them

| Invariant                                                                           | Test                                                                                                                |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| A pass works only for its purpose, its group and member, before it expires          | `token.test.ts`: round trip, expiry at the exact second, connect ≠ publish, wrong secret, edited claims, junk input |
| Whatever the order, duplicates or delays, the screen ends at the newest seq         | `client-logic.test.ts`, "ends at the newest seq…" (2,000 random nudge streams)                                      |
| It never refreshes more than once per distinct newer seq, and skips your own change | Same property, plus "skips your own change…"                                                                        |
| Reconnect waits stay within the jittered exponential step and never exceed 30 s     | `client-logic.test.ts`, reconnectDelay (2,000 runs)                                                                 |
| Presence counts a person once and leaves you out                                    | `client-logic.test.ts`, presence                                                                                    |
| Only well-formed messages are acted on                                              | `client-logic.test.ts`, parseServerMessage                                                                          |
| Live updates are on only with both settings and a 32+ character secret              | `env.test.ts`                                                                                                       |

End to end (`tests/e2e/live.spec.ts`), against the real service running locally in Cloudflare's runtime (`wrangler dev`):

1. **Live updates.** Bilal joins, and Ayesha's open screen shows him. Each sees the other viewing. Ayesha adds an expense, and Bilal's screen shows the row and "You owe Rs 500" without a reload. Bilal closes his browser, and "Bilal is viewing" disappears from Ayesha's screen.
2. **Reconnect.** Bilal's socket is cut on both sides and new ones are refused. Ayesha adds two expenses, whose nudges never reach him. When sockets are allowed again, Bilal reconnects through the real backoff and sees each expense exactly once, with the right balance.

## 4. Trade-offs, and what was deliberately not done

- **Refresh instead of applying changes.** The whole group screen is re-read on a change. That's simple and can't double-apply, but it costs a server render per change per viewer. M6 swaps it for an incremental pull of "events after seq N".
- **Pass in the URL.** Browsers can't set headers on a WebSocket. The pass lasts minutes, is scoped to one group and member, and only lets you hear numbers and names.
- **Removal takes up to about 5 minutes to bite,** and only at the room's next broadcast: until then, a removed member's open socket can still hear "seq moved" and who's viewing. It never sees ledger data. Rereading their page fails at once because of row-level security.
- **Member changes have no seq,** so every member nudge refreshes, including on the screen that made the change. They're rare.
- **Best-effort publishing.** `after()` isn't retried. If the service is down, screens catch up on reconnect or when the tab returns.
- **No message history in the room** beyond the last seq. A room that lost its storage would just mean one missed catch-up on connect.
- **Not measured yet:** the time from a write to the other screen updating. M7 measures it on a throttled phone profile.

## 5. Interview questions

1. **Why not send the new expense over the socket?**
   Then the socket becomes a second way to read data, with its own authorization, ordering and gaps to get right. Sending only "seq moved" keeps one read path, already protected by row-level security. A lost or duplicated message can't corrupt anything.

2. **How do you guarantee no duplicates and no out-of-order updates?**
   The screen doesn't apply changes, it re-reads. It refreshes only when a nudge's seq is newer than the seq it was rendered from, and refreshes never overlap: a nudge during one queues exactly one more. A property test throws thousands of random duplicated and reordered nudge streams at the rule and checks that the screen ends at the newest seq, with at most one refresh per distinct newer seq.

3. **What happens when the connection drops?**
   Nudges are lost while it's down. The browser retries with exponential backoff and jitter, up to 30 s between attempts. When the socket opens again, or the tab or network comes back while disconnected, it re-reads once. The reconnect e2e test cuts the socket, makes two changes, and checks that each appears exactly once afterwards.

4. **Why jitter?**
   If the service restarts, every phone in every group disconnects at once. Without jitter they'd all retry at the same instants: 1 s, 2 s, 4 s… "Equal jitter" waits between half and all of each step, which spreads them out.

5. **How do you stop a non-member from listening?**
   Passes come from a server action that checks active membership, and they're signed with a secret only the app and the service know. The room closes sockets whose pass has expired, and only members can renew. Even a leaked pass reveals only seq numbers and names for 5 minutes.

6. **Why one Durable Object per group?**
   All of a group's sockets meet in one place with a single thread, so broadcasting and presence need no coordination. Groups never contend with each other. With the hibernation API an idle room is evicted from memory but keeps its sockets, so idle groups cost nothing on the free plan.

7. **What does a newcomer miss, and how is it covered?**
   The page renders, then the socket opens a moment later. A change in between would be missed, so the room stores the last announced ledger seq and sends it on connect. The newer-seq rule decides whether to refresh.

8. **Why `after()` for publishing?**
   The person saving shouldn't wait on a second service. `after()` runs once the response is sent. It's best effort, which is exactly the guarantee nudges need, because correctness never depended on them.

9. **What does it cost?**
   On Cloudflare's free plan: 1 request per connection, and incoming messages count 20:1. Auto-answered pings add no duration; counted conservatively, they're 6 requests per open tab per hour. Announcements are one request each. The 100,000 requests a day cover about 16,000 tab-hours. Vercel pays one extra outbound fetch per write.

10. **What would you change at scale?**
    Replace whole-screen refreshes with M6's incremental pull, send the seq of member changes too (a per-group version for membership), and measure delivery latency in production. The room design itself scales per group and doesn't need to change.
