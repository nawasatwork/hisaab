import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allocateByWeights,
  computeBalances,
  computeSplit,
  FULL_PERCENT_BP,
  MAX_EXPENSE_PAISA,
  SplitError,
  type Allocation,
  type SplitSpec,
} from "./splits";

/**
 * M3 "done when": property tests over thousands of random cases prove splits
 * always sum exactly, leftovers are distributed deterministically and fairly,
 * and balances across a group always sum to zero.
 */

const RUNS = { numRuns: 3000 };

const sum = (a: Allocation) => Object.values(a).reduce((s, v) => s + v, 0);

const total = fc.integer({ min: 1, max: MAX_EXPENSE_PAISA });
const memberIds = fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 30 });
const weights = memberIds.chain((ids) =>
  fc
    .array(fc.integer({ min: 1, max: 1000 }), { minLength: ids.length, maxLength: ids.length })
    .map((ws) => Object.fromEntries(ids.map((id, i) => [id, ws[i]!]))),
);

/** Random basis points over `ids` summing to exactly 10,000, each ≥ 1. */
const percentages = memberIds
  .filter((ids) => ids.length <= FULL_PERCENT_BP)
  .chain((ids) =>
    fc
      .uniqueArray(fc.integer({ min: 1, max: FULL_PERCENT_BP - 1 }), {
        minLength: ids.length - 1,
        maxLength: ids.length - 1,
      })
      .map((cuts) => {
        const points = [0, ...cuts.sort((a, b) => a - b), FULL_PERCENT_BP];
        return Object.fromEntries(ids.map((id, i) => [id, points[i + 1]! - points[i]!]));
      }),
  );

describe("allocateByWeights (the exact core)", () => {
  it("always sums exactly to the total", () => {
    fc.assert(
      fc.property(total, weights, (t, w) => sum(allocateByWeights(t, w)) === t),
      RUNS,
    );
  });

  it("gives everyone their exact share rounded down, plus at most 1 paisa", () => {
    fc.assert(
      fc.property(total, weights, (t, w) => {
        const W = BigInt(Object.values(w).reduce((s, v) => s + v, 0));
        const result = allocateByWeights(t, w);
        return Object.entries(w).every(([id, weight]) => {
          const floor = (BigInt(t) * BigInt(weight)) / W;
          const got = BigInt(result[id]!);
          return got === floor || got === floor + 1n;
        });
      }),
      RUNS,
    );
  });

  it("gives the leftover paisa to the largest remainders, ties by member id", () => {
    fc.assert(
      fc.property(total, weights, (t, w) => {
        const W = BigInt(Object.values(w).reduce((s, v) => s + v, 0));
        const result = allocateByWeights(t, w);
        const rows = Object.entries(w).map(([id, weight]) => {
          const exact = BigInt(t) * BigInt(weight);
          return { id, remainder: exact % W, extra: BigInt(result[id]!) - exact / W === 1n };
        });
        // Anyone who got an extra paisa must rank ahead of anyone who didn't.
        for (const got of rows.filter((r) => r.extra)) {
          for (const missed of rows.filter((r) => !r.extra)) {
            const ahead =
              got.remainder > missed.remainder ||
              (got.remainder === missed.remainder && got.id < missed.id);
            if (!ahead) return false;
          }
        }
        return true;
      }),
      RUNS,
    );
  });

  it("is deterministic and ignores the order members were listed in", () => {
    fc.assert(
      fc.property(total, weights, fc.integer(), (t, w, seed) => {
        const entries = Object.entries(w);
        const shuffled = [...entries].sort(() => (seed % 3) - 1);
        const a = allocateByWeights(t, w);
        const b = allocateByWeights(t, Object.fromEntries(shuffled));
        return JSON.stringify(a) === JSON.stringify(b);
      }),
      RUNS,
    );
  });
});

describe("computeSplit", () => {
  it("equal: sums exactly, and nobody pays more than 1 paisa more than anyone else", () => {
    fc.assert(
      fc.property(total, memberIds, (t, members) => {
        const result = computeSplit(t, { type: "equal", members });
        const values = Object.values(result);
        return sum(result) === t && Math.max(...values) - Math.min(...values) <= 1;
      }),
      RUNS,
    );
  });

  it("shares and percentages always sum exactly", () => {
    fc.assert(
      fc.property(
        total,
        weights,
        (t, shares) => sum(computeSplit(t, { type: "shares", shares })) === t,
      ),
      RUNS,
    );
    fc.assert(
      fc.property(
        total,
        percentages,
        (t, basisPoints) => sum(computeSplit(t, { type: "percentages", basisPoints })) === t,
      ),
      RUNS,
    );
  });

  it("matches worked examples", () => {
    const [a, b, c] = ["a", "b", "c"];
    // Rs 100 three ways: the 1 leftover paisa goes to the first by member id.
    expect(computeSplit(10_000, { type: "equal", members: [c!, b!, a!] })).toEqual({
      a: 3334,
      b: 3333,
      c: 3333,
    });
    // Rs 1,000 at 2:1:1.
    expect(computeSplit(100_000, { type: "shares", shares: { a: 2, b: 1, c: 1 } })).toEqual({
      a: 50_000,
      b: 25_000,
      c: 25_000,
    });
    // Rs 99.99 at 50% / 25% / 25%: 4999.5 / 2499.75 / 2499.75 → remainders favour b, then c.
    expect(
      computeSplit(9_999, { type: "percentages", basisPoints: { a: 5000, b: 2500, c: 2500 } }),
    ).toEqual({ a: 4999, b: 2500, c: 2500 });
  });

  it("refuses what doesn't add up", () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as SplitError).code;
      }
      return "no-error";
    };
    expect(code(() => computeSplit(0, { type: "equal", members: ["a"] }))).toBe("invalid_total");
    expect(code(() => computeSplit(1.5, { type: "equal", members: ["a"] }))).toBe("invalid_total");
    expect(code(() => computeSplit(MAX_EXPENSE_PAISA + 1, { type: "equal", members: ["a"] }))).toBe(
      "invalid_total",
    );
    expect(code(() => computeSplit(100, { type: "equal", members: [] }))).toBe("no_members");
    expect(code(() => computeSplit(100, { type: "equal", members: ["a", "a"] }))).toBe(
      "duplicate_member",
    );
    expect(code(() => computeSplit(100, { type: "shares", shares: { a: 0 } }))).toBe(
      "invalid_weight",
    );
    expect(code(() => computeSplit(100, { type: "shares", shares: { a: 1.5 } }))).toBe(
      "invalid_weight",
    );
    expect(
      code(() => computeSplit(100, { type: "percentages", basisPoints: { a: 5000, b: 4999 } })),
    ).toBe("percent_sum");
    expect(code(() => computeSplit(100, { type: "exact", amounts: { a: 60, b: 39 } }))).toBe(
      "exact_sum",
    );
  });

  it("exact: returns the amounts as given when they add up", () => {
    fc.assert(
      fc.property(total, memberIds, (t, ids) => {
        // Build exact amounts that sum to t by splitting equally, then permuting.
        const amounts = computeSplit(t, { type: "equal", members: ids });
        const spec: SplitSpec = { type: "exact", amounts };
        return JSON.stringify(computeSplit(t, spec)) === JSON.stringify(amounts);
      }),
      { numRuns: 500 },
    );
  });
});

describe("computeBalances", () => {
  const ledger = fc.uniqueArray(fc.uuid(), { minLength: 2, maxLength: 12 }).chain((members) =>
    fc.array(
      fc.record({
        payer: fc.constantFrom(...members),
        amount: fc.integer({ min: 1, max: 50_000_000 }),
        involved: fc.subarray(members, { minLength: 1 }),
      }),
      { maxLength: 60 },
    ),
  );

  it("always sums to zero across the group", () => {
    fc.assert(
      fc.property(ledger, (expenses) => {
        const balances = computeBalances(
          expenses.map((e) => ({
            payerId: e.payer,
            amount: e.amount,
            splits: computeSplit(e.amount, { type: "equal", members: e.involved }),
          })),
        );
        return Object.values(balances).reduce((s, v) => s + v, 0) === 0;
      }),
      RUNS,
    );
  });

  it("matches a worked example", () => {
    // Ayesha pays Rs 900 for three; Bilal pays Rs 300 for himself and Ayesha.
    const balances = computeBalances([
      {
        payerId: "ayesha",
        amount: 90_000,
        splits: { ayesha: 30_000, bilal: 30_000, hamza: 30_000 },
      },
      { payerId: "bilal", amount: 30_000, splits: { ayesha: 15_000, bilal: 15_000 } },
    ]);
    expect(balances).toEqual({ ayesha: 45_000, bilal: -15_000, hamza: -30_000 });
  });
});
