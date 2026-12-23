# Debt simplification and settling up

Milestone M4. Decision record: [ADR 0010](../adr/0010-settle-up.md). Code: `src/domain/settle.ts` (pure). Payments in the database: `drizzle/0007_settlements.sql`, `drizzle/0008_settlement_rules.sql`.

## 1. In plain words

After a trip, everyone has a balance: some people are owed money, some owe it, and the balances add up to zero. "Settling up" means finding payments that bring everyone to zero, and the fewer payments the better.

- **A simple bound.** With n people who aren't at zero, n − 1 payments are always enough. Each payment clears at least one person, and the last payment clears two.
- **Sometimes fewer.** Suppose Hamza owes exactly what Bilal is owed. Those two can settle with one payment, and the rest of the group settles separately. In general, if people split into k groups whose balances each add up to zero, the whole group needs only n − k payments. The fewest payments possible is n − k for the largest such k.
- **How Hisaab finds it.** Finding the largest k is NP-hard in general. But a group of friends is small, so for up to 15 people with non-zero balances Hisaab checks every subset with a dynamic programme (2^15 = 32,768 states) and gets the exact answer. Above 15 it uses the greedy method: the person who owes the most pays the person owed the most, again and again. That is still correct and needs at most n − 1 payments, just not always the fewest.
- **Suggestions, not records.** Nothing changes until someone presses Record. The amount can be changed, for example for a partial payment.
- **Recording a payment.** Any member can record one for anyone, because ghost members can't record for themselves. It counts at once. Payments go into the same append-only ledger as expenses, so editing or deleting one adds a version that everyone can see.
- **Reminders.** If you're owed money, each suggestion has a "Remind on WhatsApp" link. It opens WhatsApp with the message already written, and you choose who to send it to.

## 2. Whiteboard version

```
balances (sum 0):  A +700   B +500   C −500   D −300   E −400

greedy: biggest debtor pays biggest creditor, repeat
   C→A 500,  E→B 400,  D→A 200,  D→B 100          = 4 payments

optimal: find the most zero-sum groups
   {B +500, C −500}           sum 0
   {A +700, D −300, E −400}   sum 0          k = 2, n = 5 → 5 − 2 = 3
   C→B 500,  E→A 400,  D→A 300                 = 3 payments

the dynamic programme, over bitmasks of people:
   sum[mask] = total balance of the people in mask
   dp[mask]  = max over p in mask of dp[mask − p]   (+1 if sum[mask] = 0)
   → dp[everyone] = k
   walk back through the choices → an order of people whose running sum
   returns to 0 exactly k times → cut there → the k groups → greedy in each
```

Why greedy inside a zero-sum group is enough: a group of m people needs at least m − 1 payments, because it can't be split further (that's what "the most groups" means), and greedy uses at most m − 1. Summed over the groups, that gives n − k.

## 3. Invariants and the tests that prove them

Property tests (`src/domain/settle.test.ts`, fast-check, 2,000 random cases per property). They run over two kinds of input: wide random amounts, and a few repeated amounts, where zero-sum groups are common.

| Invariant                                                                        | Test                                                                                                                                       |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Making the suggested payments brings everyone to exactly zero                    | "settles everyone exactly" (both kinds)                                                                                                    |
| At most n − 1 payments, and never more than greedy                               | "needs at most n − 1 payments, never more than greedy"                                                                                     |
| Money only moves from people who owe to people who are owed, in positive amounts | "only moves money from people who owe to people who are owed"                                                                              |
| The count is the true minimum                                                    | "finds the true minimum (matches an exhaustive search)": an independent backtracking search over who settles with whom, for up to 7 people |
| It can beat greedy                                                               | "beats greedy where zero-sum subgroups exist" (the whiteboard example)                                                                     |
| Deterministic, regardless of input order                                         | "is deterministic and ignores input order"                                                                                                 |
| Above the limit, still correct                                                   | "falls back to greedy above the limit and still settles everyone"                                                                          |
| Fast enough at the limit                                                         | "stays fast at the limit" (15 people, under 250 ms in the test). Measured separately on a development laptop: median 0.79 ms over 50 runs. |

Database (`tests/integration/settlements.test.ts`, 17 tests): payments move balances and keep them summing to zero. Two people recording the same suggestion at once make one payment; the other is refused as stale (`HA412`). Any ledger write makes an older suggestion stale, a payment not started from a suggestion skips the check, and a retry of a recorded suggestion still returns its id. Recording every suggestion against real database balances settles the group exactly. A double submit or a 5-way race makes one payment. Payment history can't be updated, deleted or truncated, even by the owner. A hand-written payment without a ledger event fails at COMMIT. Every event points at exactly one thing, of the right kind. Expenses and payments share one gapless sequence.

End to end (`tests/e2e/settle.spec.ts`): suggestions → WhatsApp message text → record both → "Everyone is settled up" → edit a payment, with its history shown → delete it. Axe checks the sheet and the detail page. A second test opens the same suggestion on two screens: the first records it, the second is told "The balances just changed" and sees the group settled, and the list shows one payment.

## 4. Trade-offs, and what was deliberately not done

- **Exact up to 15, greedy above.** The subset programme costs O(2^n · n). At 15 people that measured under 2 ms on a laptop. At 25 it would be about a thousand times slower, too slow for a phone. Groups that large are rare, and greedy is still a good answer for them.
- **Simplifying across people who never shared an expense.** The fewest payments can ask Hamza to pay Ayesha even though he only shared costs with Bilal. That's the price of fewer payments, and it was the tech lead's choice. The money is the same; only who hands it to whom changes.
- **Suggestions are computed in the browser.** It's the same pure function the server could run, and the balances are already on the page. Nothing trusts the suggestion: a recorded payment is checked by the database like any other.
- **Not a payment system.** Hisaab records that money moved and never moves it. JazzCash, Easypaisa and bank appear only as labels. Moving money needs a licensed provider and isn't free.
- **Not done:** payment requests or confirmation by the receiver (rejected, ADR 0010), reminders sent automatically, and settling one-to-one between two people outside the group view.

## 5. Interview questions

1. **Why is minimising the number of payments NP-hard?**
   It's equivalent to partitioning the people into the most groups that each sum to zero. Deciding whether even two such groups exist contains subset-sum, which is NP-complete.

2. **Then how can you claim the optimum?**
   Because n is small. The dynamic programme visits all 2^n subsets once, and n ≤ 15 means 32,768 subsets. It's exact, not a heuristic, and a property test checks it against an independent exhaustive search.

3. **Explain the DP in one minute.**
   Add people one at a time. Every time the running total returns to zero, you've closed a zero-sum group. `dp[mask]` is the most groups you can close using exactly the people in `mask`, in the best order. The answer for everyone is k, the minimum number of payments is n − k, and walking back through the choices recovers the groups.

4. **Why is greedy inside each group optimal?**
   The groups can't be split further, so each group of m people needs at least m − 1 payments: fewer would leave a smaller zero-sum group inside it. Greedy uses at most m − 1, because every step clears at least one person.

5. **Show greedy failing.**
   +700, +500, −500, −300, −400. Greedy pairs the biggest amounts first and needs 4 payments. Optimal sees {+500, −500} and settles in 3. That exact case is a unit test.

6. **What stops a suggestion from being wrong or malicious?**
   A suggestion is never stored. Only a recorded payment changes anything, and recording goes through the checked database function: both people must be in the group, the amount must be positive, and the history is append-only. Balances are then derived from the ledger, not from the suggestion.

7. **Why any member, and why no confirmation step?**
   Ghost members can't confirm anything, and a "pending" state would leave balances stale until someone acted. Recording is instant, and a wrong payment is fixed by editing or deleting it, which stays in the history with the editor's name. That's the same rule as expenses.

8. **How do balances include payments without breaking "sum to zero"?**
   A payment of x from B to A adds x to B's balance and subtracts x from A's. Each payment adds zero to the total, so the total stays zero. The integration test settles a group by recording every suggestion, and checks that every balance ends at exactly zero.

9. **Why a wa.me link and not the WhatsApp API?**
   The API costs money, needs a business account and phone numbers, and would send messages on people's behalf. A link is free, needs no number, and the person stays in control of what is sent.

10. **What happens if two people record the same suggestion at once?**
    One payment is recorded. Each form has its own id, so idempotency alone can't catch this: they look like two different payments. Instead, the suggestion carries the seq of the last ledger event it was worked out from. `record_payment` locks the group's counter row, the same row every ledger write updates, and refuses if the seq has moved. The second person's transaction waits for the first, sees the new seq, and is refused. Their screen then shows fresh suggestions with "The balances just changed". The first version of M4 shipped without this and documented the gap; it was fixed straight after, without adding a confirmation step.
