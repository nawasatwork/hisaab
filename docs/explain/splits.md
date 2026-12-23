# Split maths

Milestone M3. Decision record: [ADR 0009](../adr/0009-ledger-and-splits.md). Code: `src/domain/splits.ts` (pure), with the same rule checked again in SQL by `internal.check_expense_version` (`drizzle/0006_ledger_rules.sql`).

## 1. In plain words

An expense of some paisa has to be divided among people, and the parts must add up to **exactly** the total. Not "to within a rupee": exactly.

- **Integers only.** Money is always whole paisa (Rs 1 = 100 paisa). There is no floating point anywhere in the maths, so there are no `0.1 + 0.2` surprises.
- **Four ways to split, one engine.**
  - **Equally**: everyone weighs 1.
  - **Shares**: weights such as 2:1:1.
  - **Percentages**: entered with 2 decimals and stored as basis points (33.33% = 3333). They must add up to exactly 100.00% (10,000).
  - **Exact amounts**: nothing is computed, only checked: they must add up to the total.

  The first three all become "split this total in proportion to these whole-number weights".

- **Leftover paisa.** Rs 100 split three ways is 3333.33… paisa each. Everyone gets the rounded-down amount (3333), which leaves 1 paisa over. Leftover paisa go one each to the people whose share was cut the most. When two people's shares were cut by the same amount, the lower member id goes first. This is the **largest remainder** (Hamilton) method, the rule the tech lead chose.
- **What that guarantees.** Nobody pays more than 1 paisa above their exact share. The same inputs always give the same result. For an equal split, nobody pays more than 1 paisa more than anyone else.
- **The same rule runs three times.**
  - The browser previews the split as you type.
  - The server recomputes it from what you typed; it never trusts paisa amounts the browser computed.
  - The database checks the result again: the exact sum, and that every share is within 1 paisa of its exact value.

## 2. Whiteboard version

```
total T (paisa), weights w₁…wₙ (whole numbers)        W = Σ wᵢ

for each person i (in bigint, so T × wᵢ can't overflow):
    exactᵢ   = T × wᵢ                  ← the share, scaled by W
    baseᵢ    = exactᵢ ÷ W   (integer)  ← rounded down
    remᵢ     = exactᵢ mod W            ← how much was cut off

leftover = T − Σ baseᵢ                 ← always 0 ≤ leftover < n

sort people by remᵢ descending, ties by member id ascending
give +1 paisa to the first `leftover` people

Example: Rs 100.00 = 10,000 paisa, three people, weight 1 each, W = 3
    exact = 10,000 each → base 3333, rem 1 (all equal)
    leftover = 10,000 − 9,999 = 1 → goes to the lowest member id
    result: 3334 / 3333 / 3333   (sum 10,000 ✓)
```

Why the leftover is always smaller than the number of people: each person loses less than 1 paisa to rounding (`remᵢ / W < 1`), so together they lose less than n paisa.

## 3. Invariants and the tests that prove them

Property tests use `fast-check` and run 3,000 random cases per property: totals up to Rs 10 crore and 1 to 30 members with random ids and weights.

| Invariant                                                                       | Test                                                                                                               |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Parts sum exactly to the total, for every split type                            | `splits.test.ts`: "always sums exactly to the total", "shares and percentages always sum exactly"                  |
| Each part is its exact share rounded down, or that plus 1 paisa                 | "gives everyone their exact share rounded down, plus at most 1 paisa"                                              |
| Leftover paisa go to the largest remainders, ties by member id                  | "gives the leftover paisa to the largest remainders, ties by member id"                                            |
| Deterministic; the order members are listed in doesn't matter                   | "is deterministic and ignores the order members were listed in"                                                    |
| Equal split: nobody pays more than 1 paisa more than anyone else                | "equal: sums exactly, and nobody pays more than 1 paisa more…"                                                     |
| Balances across a group always sum to zero                                      | "computeBalances: always sums to zero across the group" (random ledgers of up to 60 expenses)                      |
| Invalid input is refused with a reason, never "fixed"                           | "refuses what doesn't add up" (zero total, fractions, percentages at 99.99%, exact amounts that miss)              |
| The database refuses splits the maths would never produce, even through raw SQL | `tests/integration/ledger.test.ts`: "refuses splits that miss the total, rigged equal shares, and bad percentages" |

## 4. Trade-offs, and what was deliberately not done

- **Largest remainder rather than "the payer absorbs the paisa" or "the first person gets it".** Both alternatives are simpler, but they always load the same person. Largest remainder is provably closest to the exact shares, and it is still deterministic. Ties go by member id, not by the order on screen: ids don't change, while screen order depends on names, which people can rename.
- **The database checks the 1-paisa bound, not the full tie order.** The SQL check refuses any split where a share is more than 1 paisa away from exact, or where the sum misses. That stops a rigged "equal" split even through the API. It does not re-derive which of two equally-cut people got the extra paisa: that would duplicate the algorithm in SQL for a 1-paisa question between two people who were both entitled to it.
- **Percentages as basis points.** 2 decimals of a percent are enough for people, and they make percentages whole numbers. They then share the same engine as shares and need no special rounding.
- **`bigint` internally.** `T × w` can exceed 2^53 (a Rs 10 crore total times 10,000 basis points is 10^14, still safe, but shares are unbounded in principle). `bigint` costs nothing at this scale and removes the question.
- **Not done: per-expense currencies.** One currency per group (tech-lead decision). Every supported currency has 2-decimal minor units, so the maths has no per-currency cases.

## 5. Interview questions

1. **Why not just use floats and round at the end?**
   Floats can't represent 0.1 exactly, and rounding every share independently can make the parts add up to 1 paisa more or less than the total. With integers and an explicit leftover rule, the sum is exact by construction.

2. **Prove the leftover is less than the number of people.**
   Each person's base is `floor(T·wᵢ/W)`, which loses `remᵢ/W < 1` paisa. Summed over n people, the loss is less than n, and it's an integer, so it's at most n − 1.

3. **Why is largest remainder "fair"?**
   It minimises the largest deviation from the exact shares: every share is within 1 paisa of exact, and the people who get the extra paisa are exactly the ones who were short-changed most by rounding down. Any other assignment of the leftover would give a paisa to someone who was cut less than someone who missed out.

4. **Hamilton has the Alabama paradox. Does that matter here?**
   The paradox: increasing the total can reduce someone's share. In Hisaab, that could happen by at most 1 paisa when an amount is edited. Each version is computed independently and shown in the history, so nobody is misled. The paradox matters for parliament seats, not for paisa.

5. **Why compute on the server when the browser already did?**
   The browser is untrusted. The server receives what the person typed (the split type and its weights), not paisa amounts, and recomputes them. The preview and the stored result agree because both run the same pure function.

6. **And why check again in the database?**
   Defence in depth: a bug in the server, or someone calling the database function directly, still can't store a split that misses the total or is rigged. The check runs in a deferred constraint trigger, so even raw SQL by the table owner fails at COMMIT.

7. **How do you test something with this many inputs?**
   Property-based tests: state the invariant ("sums exactly", "within 1 paisa"), and let fast-check generate thousands of random totals, member sets and weights. When one fails, it shrinks it to a minimal counterexample. It found one during development: an exact split with a zero part, which led to allowing zero in exact splits.

8. **What happens with Rs 0.01 split between two people?**
   One person owes 1 paisa and the other owes 0, chosen by member id. Exact splits allow a zero part for this reason: the result must round-trip when the expense is edited.

9. **Why basis points for percentages instead of free decimals?**
   A whole number of basis points can be checked to sum to exactly 10,000, with no tolerance needed. "33.33 + 33.33 + 33.34" is exact. A float version would need an epsilon, and epsilons hide bugs.

10. **Where would this break at scale?**
    It wouldn't, for the maths: it's O(n log n) in the number of people per expense, and n is capped at 100. The cost that grows is reading balances, which is the ledger's concern (see [ledger.md](ledger.md)).
