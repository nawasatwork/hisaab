# Offline sync and conflicts

Milestone M6. Decision records: [ADR 0005](../adr/0005-sync-model.md) (the model), [ADR 0012](../adr/0012-offline-sync.md) (M6's choices: first edit wins, scope).

Code:

- `src/sync/protocol.ts`: what the browser and server say to each other, with small hand-written checks for the server's replies. `src/sync/schemas.ts`: the zod schemas, used by the server and by the property tests that hold those checks to them (M7, [ADR 0013](../adr/0013-pwa-and-performance.md)).
- `src/sync/state.ts`: the device's copy, and how the screen is worked out from it. Pure.
- `src/sync/engine.ts`: push, pull, retry, the outbox. No browser APIs, so the simulator can drive it.
- `src/sync/idb-store.ts`, `src/sync/client.ts`, `src/sync/react.ts`: IndexedDB, browser signals, React.
- `src/server/sync-store.ts` and `src/app/api/groups/[groupId]/sync/route.ts`: the server half.
- `src/sync/simulator.test.ts` and `src/sync/testing/fake-server.ts`: the network simulator.

## 1. In plain words

Bilal is in a shop with one bar of signal. He adds "Chai, Rs 300". It must appear at once, count in the balances at once, and reach everyone else when the signal comes back, exactly once.

- **Write here first.** The change goes into a queue on the phone (the outbox, in IndexedDB) and shows on screen straight away, marked "Waiting to send". The phone's copy of the group plus the queue _is_ the screen.
- **Every change has its own id.** The phone picks the expense's id when the form opens. Sending the same change twice can only ever make one expense: the server recognises the id. So the phone can resend freely, which is what makes an unreliable network safe.
- **The server puts things in order.** Each accepted change gets the next number in the group's gapless sequence. A phone asks "what happened after number 41?", and because numbers become visible strictly in order, it can't miss one.
- **Push, then pull.** Whenever the phone syncs a group, it sends its queue in order, then fetches everything after its last number. A live nudge from M5 just triggers a sync.
- **First edit wins.** If Ayesha changed the expense before Bilal's edit arrived, the server refuses Bilal's (it was based on version 1, the current one is 2). Nothing is overwritten. Bilal sees a card: "Your edit to “Lunch” wasn't saved", with "Make my change again" or "Keep their version". Money doesn't change without a person deciding.
- **Nothing silently disappears.** A queued change leaves the queue only when the server accepted it (and the phone has the confirmed copy), or when the person dismisses a refusal.

## 2. Whiteboard version

```
 phone                                              server
 ──────────────────────────────────────────         ─────────────────────────────────────
 confirmed copy {records, seq=41}
 outbox [#1 add Chai v1 (pending)]
 screen = confirmed + outbox replayed  ◄── shows Chai now, "waiting to send"

 sync run:
   1. push  [#1]  ─────────────────────────────────►  each op: own transaction, checked fns
                                                      add_expense(id …) → seq 42
            ◄──────────────────────────── {#1: ok}
      #1 → "done" (still replayed: no blink)
   2. pull  after=41  ─────────────────────────────►  events 42.. (≤500) + latest records
            ◄────────────────── {seq 42, Chai v1, members, more:false}
      confirmed ← merge (higher version wins), seq=42
   3. drop "done" items, in the same update

 conflict:
   Bilal (offline) edits Lunch v1→v2 … Ayesha (online) edits Lunch v1→v2 first
   Bilal pushes {expected: 1} ──►  latest is 2, not by Bilal → HA409 → {rejected: conflict}
   #n → "failed": card, not counted in balances
   "Make my change again" → editor on Ayesha's v2 with Bilal's values → new op {expected: 2}
```

Three rules to redraw from memory:

1. **Screen = confirmed records + outbox replayed on top**, skipping an op whose version the confirmed copy already has.
2. **A record only moves forward**: a page applied twice, late or out of order can't make anything older.
3. **An op leaves the outbox only after a pull confirms it, or when a person dismisses its refusal.**

## 3. Invariants and the tests that prove them

| Invariant                                                                            | Proved by                                                                                                                     |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Whatever the network does, every phone ends with the server's records and seq        | simulator: "converges with nothing lost or doubled", 300 random schedules per CI run (5,000 locally)                          |
| No change is applied twice, even when replies are lost and everything is resent      | simulator (the fake server counts versions written per op); `sync.test.ts` "makes one expense when the same op arrives twice" |
| Nothing is lost: each change is applied, or shown as refused                         | simulator check 3                                                                                                             |
| Nothing shown as refused was actually applied                                        | simulator check 4; `sync.test.ts` "recognises a resent edit as done even after someone edited on top" (migration 0010)        |
| First edit wins: a second edit from the same version is refused, nothing overwritten | `sync.test.ts` "first edit wins"; e2e `offline.spec.ts` "first edit wins; … can make it again"                                |
| The device's balances equal the database's                                           | `sync.test.ts` property "after any mix of adds, edits, deletes and payments from two people"; simulator check 5               |
| Pulling pages in any order or twice never moves a record backwards                   | `state.test.ts` "only ever moves a record forward" (property)                                                                 |
| A queued row never blinks out while being confirmed                                  | `engine.test.ts` "comes back saved … and the row never blinks out"                                                            |
| A burst of nudges costs at most one extra run                                        | `engine.test.ts` "runs at most one follow-up"                                                                                 |
| Your own queued changes don't make a suggested payment stale; anyone else's do       | `sync.test.ts` "doesn't count the device's own queued changes as staleness" (migration 0011)                                  |
| Another user's copy never shows: it's wiped when someone else signs in               | `engine.test.ts` "wipes another user's copy on start"                                                                         |
| The browser store behaves exactly like the in-memory one                             | `store.test.ts`, the same tests against both (`fake-indexeddb`)                                                               |
| Offline changes show at once and reach others when back online                       | e2e `offline.spec.ts` "changes made offline show at once …"                                                                   |

**Two bugs the simulator found** (both fixed in M6):

- The engine read the outbox, awaited a storage write, then saved the old list. A change queued during that await vanished from memory (it stayed in storage, unsent until a reload). Fix: read the outbox again after every await.
- The server recognised a retried edit only while it was still the latest version. Lost reply, someone edits on top, resend: "someone else changed this". Fix: migration 0010 checks the exact version the retry would have written.

## 4. Trade-offs, and what was deliberately not done

- **Our own engine, not ElectricSQL/Replicache/PowerSync** (ADR 0005): the point is to own and prove it, and an append-only ledger already merges cleanly.
- **No CRDTs.** Uniquely identified, append-only events already merge in any order. The one real conflict (two edits of one expense) is a business rule, and the rule is "a person decides".
- **First edit wins, not last.** Last-writer-wins is simpler for the late editor, but someone's correction to a money figure could vanish unseen.
- **Push before pull.** The pull then confirms the push in the same run, so there's never a gap where an accepted change has left the outbox but isn't in the confirmed copy.
- **A form waits up to 8 s** for the server. Online, nothing changes: errors still show in the form. Offline, it doesn't hang.
- **Snapshot per group as one IndexedDB record.** Simple and atomic. Splitting it by record is the move if very large groups ever make it slow (not measured yet).
- **Not offline: opening the app, detail pages, group settings, sign-in.** Opening offline needs the M7 app shell. The rest needs the server's checks.
- **The pull sends the latest version of each touched record**, not every version. History stays on the server (the detail page). That keeps pulls small.
- **Custom header for CSRF.** `X-Hisaab-Sync` forces a CORS preflight for cross-site requests; SameSite cookies are the second layer.

## 5. Interview questions

**Q1. Why can't a phone miss a change when it asks for "everything after 41"?**
Because seqs are allocated while holding a lock on the group's counter row, in the same transaction as the write. Within a group, writers queue, so 42 can't become visible before 41. A global `bigserial` wouldn't do: values are taken at insert, but rows become visible at commit, so 42 can commit before 41 and a reader moves past 41 forever.

**Q2. The reply to a push is lost. What happens?**
The ops stay "pending" and are resent on the next run. Each op is idempotent: an add carries the expense id, an edit carries the version it started from. The server recognises "this exact change by this person already happened" and answers ok without writing. The simulator drops replies at random to prove it.

**Q3. Your retry check had a bug. How did you find it, and why did unit tests miss it?**
The simulator found it: lost reply, then another phone edits on top, then the resend. Each step on its own was tested; the bug needed the sequence. The old check compared with the _latest_ version, which assumed nothing came after. Migration 0010 checks the exact version the retry would have written.

**Q4. Why first edit wins?**
It's money. With last-writer-wins, Ayesha corrects an amount, then Bilal's older offline edit silently replaces it, and nobody notices. With first edit wins, the late editor is told and decides. It also needed no new server logic: the expected-version check existed since M3.

**Q5. How does the screen show a change that isn't on the server yet without double-counting it afterwards?**
The screen is the confirmed copy with the outbox replayed on top. Each op knows the version it produces. If the confirmed record already has that version (or a later one), the op is skipped. So after the pull brings version 1 of "Chai", the queued "add Chai" stops applying, and it counts once.

**Q6. A payment recorded offline from Settle up: how do you stop double payments without blocking your own offline changes?**
The payment carries the seq its suggestion came from, plus the list of changes this phone had queued then (id and version). The database refuses it if any event after that seq isn't on the list. So your own queued expense is fine, and someone else's payment of the same debt makes yours stale. The card then says so, and offers "Record anyway" after checking.

**Q7. What happens when someone else signs in on the same phone?**
The store remembers whose data it holds. On start, a different user wipes it before anything is read; the engine won't read storage until that check is done. Signing out wipes it too, with a warning if changes haven't been sent.

**Q8. How do two tabs stay consistent?**
They share IndexedDB. The outbox uses IndexedDB's auto-increment keys, so both tabs' changes get distinct, ordered places. After a change, a tab posts the group id on a BroadcastChannel and the others re-read it. If both tabs push the same op, idempotency makes the second a no-op.

**Q9. How do you know the device's balances match the database's?**
They're computed twice by design: `memberTotals` on the device, `app.group_balances` in SQL. An integration property test generates random histories from two people, pulls them in random page sizes, and checks the two agree to the paisa. The simulator checks the same against the fake server.

**Q10. What would you change for groups with 10,000 expenses?**
Measure first. Likely moves: store records individually in IndexedDB instead of one snapshot per group, and page the activity list in the UI. The protocol already pages pulls (500 events), so the network side scales as is.
