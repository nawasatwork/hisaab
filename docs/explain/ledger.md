# The ledger: append-only history, a gapless sequence, idempotency

Milestone M3. Decision record: [ADR 0009](../adr/0009-ledger-and-splits.md). Tables: `drizzle/0005_ledger.sql` (generated from `src/db/schema.ts`). Rules and functions: `drizzle/0006_ledger_rules.sql`. Reads: `src/server/ledger.ts`. Writes: `src/server/expense-actions.ts`.

## 1. In plain words

Think of a shared notebook kept in pen. You never erase a line. To correct one, you write a new line underneath, and to delete one you cross it out where everyone can still read it.

- **Four tables, all add-only.**
  - `expenses`: one row per expense, with an id **chosen by the browser**.
  - `expense_versions`: the content of each version: what, how much, who paid, which day, how it was split. Version 1 is the original. An edit adds version 2, 3, … A deletion is a version too, marked `deleted`.
  - `expense_splits`: who owes how many paisa, per version.
  - `ledger_events`: one numbered entry per change: created, revised or deleted.
- **Nothing is ever changed or removed.** The app's database role has no UPDATE or DELETE on these tables. A trigger refuses UPDATE, DELETE and TRUNCATE even for the table owner. A mistake is corrected by adding a version.
- **Balances are worked out, not stored.** For each expense, take its latest version, and skip it if that version is a deletion. Your balance is what you paid minus what you owe across those versions. It's computed by one SQL function on every read, so it can never drift from the history.
- **Numbered without gaps.** Each group's events are numbered 1, 2, 3… with no gaps, ever. In M6 a phone that was offline will ask for "everything after number 41", and a gap would look like a missing change. A trigger takes the next number from a per-group counter row, which stays locked until the transaction ends. If the write fails, the number is given back along with everything else.
- **Pressing Save twice makes one expense.** The browser picks the expense id when the form opens. Sending the same id with the same content again just returns the existing expense. Sending the same id with different content is refused, so an id can't be reused to overwrite something.
- **Concurrent edits don't overwrite each other.** An edit says which version it started from. If someone else saved in between, the edit is refused with "someone else changed this expense: reload and try again". A retry of your own edit that already went through is recognised and treated as done.

## 2. Whiteboard version

```
browser: form opens → id = crypto.randomUUID()
         Save → saveExpense({ id, amount, payer, split spec, expectedVersion })
                    │
server action:      ├─ session ✓, rate limit ✓, shape ✓ (zod)
                    ├─ computeSplit(amount, spec)  → paisa per person (pure maths)
                    └─ withUser(...) → app.add_expense / app.revise_expense
                                              │   SECURITY DEFINER, checks who's asking
database:                                     ▼
   INSERT expenses (id) ON CONFLICT DO NOTHING ──► already there? same content → return id
                                                                  different     → HA409
   INSERT expense_versions (v)                     ┐
   INSERT expense_splits   (v, per person)         │ one transaction
   INSERT ledger_events    → trigger sets seq:     │
        UPSERT internal.group_counters             │  (row lock held until COMMIT)
        seq = last_seq + 1                         ┘
   COMMIT → deferred trigger, per new version:
        splits sum = amount? weights fit the type? each share within 1 paisa?
        versions consecutive? nothing after a deletion? exactly one event?
        any "no" → the whole transaction rolls back

reads:  app.group_balances(group)  =  Σ paid − Σ owed over latest non-deleted versions
```

Group membership is enforced by the table design itself: composite foreign keys such as `(member_id, group_id) → group_members(id, group_id)` make it impossible to store a payer or split member from another group.

## 3. Invariants and the tests that prove them

All in `tests/integration/ledger.test.ts`, run against real Postgres 17 as the real roles (69 integration tests in the suite, 23 of them for the ledger).

| Invariant                                                              | Test                                                                                                                         |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Balances are derived from the latest versions and sum to zero          | "splits Rs 900 three ways and derives balances that sum to zero"; "lets any member revise; … balances use the latest"        |
| Same request twice → one expense, one version, one event               | "makes one expense when the same request is sent twice"                                                                      |
| Five identical requests at once → one expense                          | "makes one expense when five identical requests race"                                                                        |
| A reused id with different content is refused, also across groups      | "refuses a reused id with different content instead of overwriting"                                                          |
| History can't be rewritten, even by the owner                          | "can't UPDATE, DELETE or TRUNCATE history"                                                                                   |
| A hand-written version that doesn't add up fails at COMMIT             | "fails at COMMIT when a hand-written version's splits don't sum to its amount"                                               |
| Slipping a split into a committed version fails                        | "fails at COMMIT when a split is slipped into an already-committed version" (sum check, plus a foreign key for other groups) |
| Every version has an event; versions are consecutive                   | "fails at COMMIT for a version without a ledger event, or after a gap"                                                       |
| The sequence is assigned by the database, gapless, per group           | "assigns seq itself…"; "is gapless under concurrency and across failed writes"; "numbers each group independently"           |
| A stale edit is refused; a retried edit is recognised                  | "refuses an edit based on a stale version, and treats a retried edit as done"                                                |
| Deleting is a version; deleted expenses leave balances; no edits after | "deletes as a new version, drops it from balances, and allows no edits after"                                                |
| Someone who left stays on old expenses but can't be added to new ones  | "keeps someone who left on old expenses, but not on new ones"                                                                |
| Outsiders get nothing; the app role can't write directly               | "gives an outsider nothing…"; "gives the app role no INSERT, UPDATE or DELETE…"                                              |
| Currency is fixed once a group has expenses                            | "can change until the first expense, then never, not even by the owner"                                                      |

End to end (`tests/e2e/ledger.spec.ts`, production build, Pixel 7 profile): add → balance → edit with an exact split and "left to assign" → history → delete, with axe checks on the form and the detail page. A second test double-submits the form in the same tick and finds one expense, also after a reload.

## 4. Trade-offs, and what was deliberately not done

- **Versions rather than an event log of field changes.** Each version is a full snapshot. Showing an expense is one row plus its splits, and the history is a list of snapshots that can be compared. A pure "field X changed to Y" log would need replaying to show anything. Snapshots cost a few hundred bytes per edit.
- **Derived balances rather than a stored balance table.** A stored balance would be faster to read, but it's a second copy of the truth that can drift. At tens of members and hundreds of expenses per group, computing on read is cheap. M7 measures it and adds a projection only if the numbers ask for one.
- **A counter row rather than a Postgres SEQUENCE.** Sequences are faster, but they skip numbers on rollback. The price of the counter is that writes in the _same group_ queue behind each other for the length of a transaction, which is milliseconds. Different groups don't contend.
- **The client chooses the id.** It makes retries safe without a separate idempotency-key table, and it is what offline creation in M6 needs anyway. The cost is trusting the client to pick random ids: a client that reuses an id gets a refusal, never someone else's expense.
- **Optimistic concurrency, not locks held while you type.** Edits carry the version they started from. A conflict is rare (two people editing the same expense in the same minute) and is reported, never silently merged. M6 decides the offline conflict rule.
- **Not done yet:** undelete (it would be a new version, and the model allows it), categories, receipts, and paging past the latest 200 expenses (M6 sync brings incremental loading).

## 5. Interview questions

1. **How do you guarantee history can't be rewritten?**
   Three layers. The app role has no UPDATE, DELETE or TRUNCATE privilege on the ledger tables. A BEFORE trigger raises on those operations for everyone, including the table owner. And a correction is modelled as a new version, so the app never needs to change a row. A superuser could still disable triggers: protecting against that would take an external audit log, and that's out of scope.

2. **Why does the sum check run at COMMIT instead of on each INSERT?**
   A version and its splits are inserted as several rows. After the first split row, the sum is legitimately incomplete. A deferred constraint trigger waits until the transaction commits, when the version is complete, then checks it. The checked function also calls the same check right away, to give a readable error sooner.

3. **Two people press Save on the same new expense at the same moment. What happens?**
   It's the same form, so the same id. The first INSERT takes the primary key. The second's `ON CONFLICT DO NOTHING` waits for the first to commit, then finds the row and compares content. Same content → it returns the existing id. The race test fires five at once and finds one expense and one event.

4. **What if the request succeeded but the response was lost, and the client retries?**
   That's the same case: the retry carries the same id and content, so it returns the existing expense. For edits, the retry says "based on version 1" while the latest is version 2. The function sees that version 2 has the same content and was written by the same member, and returns 2 instead of reporting a conflict.

5. **Why must the sequence be gapless?**
   M6 sync asks "give me events after N". If numbers could be skipped, a client couldn't tell a skipped number from an event it hasn't received yet: it would either wait forever or miss one. With no gaps, "I have 1..41" is a complete statement.

6. **How is it gapless under concurrency?**
   A BEFORE INSERT trigger on `ledger_events` upserts the group's counter row and takes `last_seq + 1`. The upsert row-locks the counter until COMMIT, so a second writer in the same group waits, then sees the committed value. On rollback the increment is undone with everything else. The writer's own seq value is ignored, so even raw SQL can't choose one.

7. **What's the cost of that lock?**
   Writes to the same group run one at a time for the length of a transaction, which is a few milliseconds. A group of friends doesn't produce hundreds of writes per second. Different groups don't contend at all.

8. **Why not store balances and update them in the same transaction?**
   It would be correct as long as every code path remembers to update them, which includes future ones. Deriving them means there's nothing to remember. The trade is read cost, which is small at this scale and will be measured in M7 before anything is optimised.

9. **How do you stop someone from adding a person from another group to an expense?**
   With composite foreign keys: splits reference `(member_id, group_id)` in `group_members`, which has a matching unique constraint. A member of group B simply doesn't exist as `(id, group A)`, so Postgres refuses the row. The integration test tries it as the owner and gets a foreign-key violation (23503).

10. **Someone left the group. What happens to their expenses?**
    Their member row stays, marked as left, so old expenses still point at them and their balance is still shown while it isn't zero. They can't be put on a new expense. An old expense they're on can still be corrected without removing them, because the function allows the people already on the version being revised.
