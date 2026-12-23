# ADR 0009: The ledger: append-only expense versions, exact splits, derived balances

- Status: Accepted (rules chosen by tech lead, 2026-12-23)
- Date: 2026-12-23
- Builds on: [ADR 0005](0005-sync-model.md) (event log, gapless per-group sequence), [ADR 0008](0008-authorization-model.md) (RLS, checked functions)

## Context

M3 adds money. The brief's rules:

- integer paisa everywhere;
- splits sum exactly to the total;
- the ledger is append-only and balances are derived;
- the database enforces integrity even if the API is bypassed;
- a double-sent create makes one expense.

## Decisions (made by the tech lead)

1. **Currency: one per group**, chosen when the group is created, PKR by default. Every expense in a group uses that currency, so a balance is one plain sum. Per-expense currencies would need exchange rates and rules for "the rate on which day". If ever needed, they can be added later without rewriting history.
2. **Leftover paisa: largest remainder, stable order.** Each person's exact share is computed as a fraction. Everyone gets the rounded-down paisa, then the leftover paisa go one each to the people whose fractions were cut the most. Ties go by a fixed member order (member id). This is the Hamilton method. It is deterministic, nobody gets more than 1 paisa above their exact share, and it's the fairest rounding in the sense that no other rounding is closer to the exact shares.
3. **Edit rights: any active member** may edit or delete an expense. Nothing is lost: every version and every deletion stays in the history with who made it, like a shared notebook where crossed-out lines stay readable.

## Design

### Split maths (`src/domain/splits.ts`)

A pure function turns (total, split spec) into `{memberId → paisa}`. Four split types share one exact core, which allocates integer weights by largest remainder:

| Type        | Input                                                          | Weights                       |
| ----------- | -------------------------------------------------------------- | ----------------------------- |
| equal       | members                                                        | 1 each                        |
| shares      | member → positive integer                                      | the shares                    |
| percentages | member → basis points (2 decimals), summing to exactly 100.00% | the basis points              |
| exact       | member → paisa, summing to exactly the total                   | none: validated, not computed |

No floating point anywhere: shares are computed as integer quotient and remainder (`total × weight ÷ Σweights`), using `bigint` internally so even large totals can't overflow.

### Ledger tables

- **`ledger_events`**: one row per change, with `(group_id, seq)` unique. `seq` is **gapless per group**, taken from a counter row in `group_counters` that is locked with `FOR UPDATE` in the same transaction. It isn't a global sequence, because those skip numbers on rollback. M6's sync pulls "events after seq N" per group.
- **`expenses`**: one row per expense, with an id **chosen by the client** (the idempotency key) and its group.
- **`expense_versions`**: an immutable version (1, 2, 3…) holding amount, description, payer, split type, date and a deleted flag. A deletion is a version too.
- **`expense_splits`**: the immutable per-member paisa for one version.
- All four tables are **INSERT-only**. `hisaab_app` has no UPDATE or DELETE on them, and a trigger raises on UPDATE or DELETE **even for the owner**, so bypassing the app can't rewrite history.
- A **deferred constraint trigger** checks at commit that each version's splits sum to its amount and that every payer and split member belongs to the group. Raw SQL that inserts a bad version fails at COMMIT.
- **Writes** go through checked functions (`app.add_expense`, `app.revise_expense`, `app.delete_expense`), as in ADR 0008. **Reads** go through RLS (members only).
- **Idempotent create:** `add_expense(id, …)` with an id that already exists and identical content returns the existing expense. The same id with different content is an error. So a retried request never makes two expenses, and a reused id can't overwrite one.

### Balances

A member's balance is `Σ paid − Σ owed` over the **latest non-deleted version** of each expense in the group. It is computed in SQL on read. Groups are small (tens of members, hundreds of expenses), so a cached projection isn't justified yet. M7 measures this and adds one only if the numbers say so. Balances in a group always sum to zero, and a property test proves it on random ledgers.

## Consequences

- History is complete and auditable. Showing "who changed what" is a join, not a log to keep in sync.
- Storage grows with every edit. A version is a few hundred bytes, which is negligible on Neon's 1 GB.
- Correcting a mistake is always another version, never an UPDATE: the same model M6's offline sync needs, where replaying events must be safe.
- The group's currency is fixed once expenses exist. Changing it would silently reinterpret history.
