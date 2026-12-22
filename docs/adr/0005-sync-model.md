# ADR 0005: Sync model: our own event log, durable outbox and per-group cursor

- Status: Accepted (chosen by tech lead, 2026-12-22)
- Date: 2026-12-22
- Detailed design: M6, with its own conflict-rule ADR and `docs/explain/sync.md`

## Context

- The ledger is append-only: expenses, edits, deletions and settlements are events, and balances are derived from them.
- Clients go offline for hours on unreliable 3G, retry blindly, and may run stale app code.
- The portfolio's main claim is "correct when the network can't be trusted", proven by a deterministic simulator. We must own, and be able to explain, every step of sync.

## Options

|     | Option                                                                                                      | For                                                                            | Against                                                                                                                                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | **Our own: client-generated event ids, durable outbox, server-assigned per-group sequence, pull by cursor** | Fits append-only naturally. Every invariant is ours to test. Small and boring. | We build and debug it ourselves. That is also the point.                                                                                                                                      |
| B   | Off-the-shelf engine (ElectricSQL, PowerSync, Zero/Replicache)                                              | Faster. Battle-tested.                                                         | Removes the thing we want to prove. Fights append-only tables and our RLS design. Free tiers are limited.                                                                                     |
| C   | CRDTs (Automerge, Yjs)                                                                                      | Merge with no server ordering.                                                 | Overkill. An append-only set of uniquely-identified events already merges in any order. The only real conflict, two concurrent edits of one expense, is a business rule, not a merge problem. |

## Decision

**Option A.** In outline:

1. **Write locally first.** The client creates an event with a client-generated UUID, applies it to IndexedDB at once (optimistic UI), and appends it to a durable outbox.
2. **Push idempotently.** The outbox sends events to the server. A unique constraint on the event id makes a resend a no-op, so retries and duplicate requests are safe by construction.
3. **The server orders.** On insert, each event gets the next **per-group sequence number**, allocated while holding a row lock on that group's counter. Numbers are therefore gapless and in commit order within a group.
4. **Pull by cursor.** Clients ask for "events for group G after seq N" and store the new N.
5. **Derive state deterministically.** Local state = confirmed events in seq order, then pending local events replayed on top. Balances are a pure function of that list.
6. **Protocol versioning.** Every sync request carries a protocol version. The server rejects versions it no longer understands, with a clear "please update" response.

### Why per-group sequences, not a global `bigserial`

A sequence value is taken when a row is inserted, but the row becomes visible only when its transaction commits. Two transactions can take 41 and 42 and commit as 42, then 41. A client that pulls between the two commits sees 42 and moves its cursor past 41, so it never sees event 41. That event is **silently lost** for that client.

Allocating the number while holding the group's row lock serialises writers within a group. Numbers then become visible in order, and "after seq N" can't skip anything. The cost: writes to the _same group_ are serialised. Groups are small and human-paced, so that cost doesn't matter.

The M6 simulator will try to break exactly this.

## Consequences

- Real-time (ADR 0002) only needs to say "seq moved". Clients reuse the pull path.
- Concurrent edits of the same expense need an explicit rule. That's a separate checkpoint in M6. Current lean: the later server sequence wins, and history shows both edits flagged as concurrent.
- Group membership changes and the scope of offline sync (ledger only) get their own design in M6.
- More code to own: outbox, cursor store, replay. All of it pure and testable in `src/domain` and `src/sync`.
