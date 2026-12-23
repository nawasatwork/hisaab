# ADR 0010: Settling up: payments in the ledger, optimal suggestions, WhatsApp reminders

- Status: Accepted (rules chosen by tech lead, 2026-12-23)
- Date: 2026-12-23
- Builds on: [ADR 0009](0009-ledger-and-splits.md) (append-only ledger, derived balances)

## Context

M3 shows who owes what. M4 lets people settle up:

- record that someone paid someone back;
- suggest the fewest payments that clear the group;
- make chasing money easy.

The rules from M3 still hold: integer paisa, append-only history, and integrity enforced by the database.

## Decisions (made by the tech lead)

1. **Suggestions: optimal, with a greedy fallback.**
   - The minimum number of payments is n − k: n is the number of people with a non-zero balance, and k is the largest number of groups those people split into whose balances each sum to zero.
   - Up to 15 such people, Hisaab finds that k exactly with a dynamic programme over subsets (2^15 = 32,768 states), then settles each group on its own.
   - Above 15 people it uses greedy: the person who owes the most pays the person owed the most. That needs at most n − 1 payments.
   - Measured on a development laptop (Node 26): the worst case at 15 people took a median of 0.79 ms over 50 runs. Phones will be slower. That is not yet measured; M7 does it.
2. **Payments: any active member records them, and they count at once.** This is the same rule as expenses. A pending/confirm flow was rejected: ghost members can never confirm, and balances would sit stale until someone acts. Mistakes are corrected by editing or deleting the payment, which adds a version that everyone can see.
3. **WhatsApp reminders: a plain `https://wa.me/?text=…` link.** It opens WhatsApp with a ready-made message, and the person picks the contact and presses send.
   - It's free, needs no API or account, and sends nothing automatically.
   - Hisaab never learns anyone's phone number.
4. **Stale suggestions are refused (added after M4 shipped, 2026-12-23).** Two people tapping Record on the same suggestion at once used to create two payments, which silently made the balances wrong. Now recording from a suggestion refuses if the ledger moved on since the suggestion was worked out, and the person sees fresh suggestions. No confirmation step was added: the normal path is unchanged.

## Design

- **Tables**, in the same pattern as expenses:
  - `settlements`: client-chosen id, which is the idempotency key.
  - `settlement_versions`: from, to, amount, day, optional method and note, a deleted flag, and the author.
  - Both are INSERT-only. UPDATE, DELETE and TRUNCATE are refused, even for the owner.
  - Composite foreign keys keep both people inside the group, and a check makes "from" and "to" different people.
- **Events**: `ledger_events` gains `settlement.recorded`, `settlement.revised` and `settlement.deleted`. Each event points at exactly one expense version or exactly one settlement version, enforced by a check. Numbering stays gapless per group, from the same counter.
- **Functions**:
  - `app.record_payment` is idempotent: the same id and content returns the existing payment; the same id with different content is refused.
  - `app.revise_payment` and `app.delete_payment` take the version the editor saw, and recognise their own retries.
  - **Stale check** (`drizzle/0009_stale_settle_check.sql`): the group screen reads the seq of the last ledger event before the balances. A payment started from a suggestion sends that seq back. `app.record_payment` locks the group's counter row (the row every ledger write already upserts, so writers in one group queue on it) and refuses with `HA412` if the seq differs. The check and the write are atomic. A retry of a payment already recorded is recognised before the check. Payments not started from a suggestion skip it.
- **Balances**: `app.group_balances` adds payments. The person who paid back is credited; the person who received is debited. Balances still sum to zero.
- **Suggestions** are computed from balances by the pure `suggestPayments` (`src/domain/settle.ts`). They're advice, not records: nothing is stored until someone records a payment, which can be partial.

## Consequences

- Settling is just more ledger history: auditable, and safe to replay in M6's sync.
- Optimal suggestions sometimes ask someone to pay a person they never shared an expense with. That is the nature of simplification. Every suggestion shows who pays whom and how much, and recording one is always the person's choice.
- A payment recorded from a suggestion is refused after _any_ ledger write since, even an unrelated expense. That costs a needless refresh now and then, and it's always safe: the person sees suggestions based on the current balances.
- The 15-person limit is a performance guard, not a correctness one. Above it, suggestions are still correct and at most n − 1 payments, just not always the fewest.
