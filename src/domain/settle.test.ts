import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyPayments,
  OPTIMAL_LIMIT,
  SettleError,
  suggestPayments,
  suggestPaymentsGreedy,
} from "./settle";

/**
 * M4 "done when": property tests prove the suggestions settle everyone,
 * never need more than n − 1 payments, are never worse than greedy, and are
 * the true minimum (checked against an independent exhaustive search).
 */

const RUNS = { numRuns: 2000 };

/** Balances summing to zero: random amounts, the last one balances them. */
const balancesOf = (amount: fc.Arbitrary<number>, maxPeople: number) =>
  fc.uniqueArray(fc.uuid(), { minLength: 2, maxLength: maxPeople }).chain((ids) =>
    fc.array(amount, { minLength: ids.length - 1, maxLength: ids.length - 1 }).map((amounts) => {
      const last = -amounts.reduce((s, a) => s + a, 0);
      return Object.fromEntries(ids.map((id, i) => [id, i < amounts.length ? amounts[i]! : last]));
    }),
  );

/** Wide amounts: zero-sum subgroups are rare, so this mostly exercises the general case. */
const anyBalances = balancesOf(fc.integer({ min: -5_000_000, max: 5_000_000 }), 20);
/**
 * Few distinct amounts: zero-sum subgroups are common (e.g. +500 and −500),
 * which is exactly where the optimal method should beat greedy.
 */
const clusteredBalances = balancesOf(
  fc.constantFrom(-1500, -1000, -500, -300, -200, 200, 300, 500, 1000, 1500),
  OPTIMAL_LIMIT,
);
const smallBalances = balancesOf(fc.constantFrom(-700, -500, -300, -200, 200, 300, 500, 700), 7);

const nonZero = (b: Record<string, number>) => Object.values(b).filter((v) => v !== 0).length;

/**
 * Independent check: the minimum number of payments by exhaustive search
 * (backtracking over who settles with whom). Exponential, so small n only.
 */
function exhaustiveMinimum(balances: Record<string, number>): number {
  const debts = Object.values(balances).filter((v) => v !== 0);
  function search(start: number): number {
    while (start < debts.length && debts[start] === 0) start++;
    if (start === debts.length) return 0;
    let best = Infinity;
    for (let i = start + 1; i < debts.length; i++) {
      if (debts[i]! * debts[start]! < 0) {
        debts[i]! += debts[start]!;
        best = Math.min(best, 1 + search(start + 1));
        debts[i]! -= debts[start]!;
      }
    }
    return best;
  }
  return search(0);
}

describe("suggestPayments", () => {
  for (const [name, balances] of [
    ["any balances", anyBalances],
    ["clustered balances", clusteredBalances],
  ] as const) {
    it(`settles everyone exactly (${name})`, () => {
      fc.assert(
        fc.property(balances, (b) =>
          Object.values(applyPayments(b, suggestPayments(b))).every((v) => v === 0),
        ),
        RUNS,
      );
    });

    it(`needs at most n − 1 payments, never more than greedy (${name})`, () => {
      fc.assert(
        fc.property(balances, (b) => {
          const n = nonZero(b);
          const count = suggestPayments(b).length;
          return count <= Math.max(0, n - 1) && count <= suggestPaymentsGreedy(b).length;
        }),
        RUNS,
      );
    });

    it(`only moves money from people who owe to people who are owed (${name})`, () => {
      fc.assert(
        fc.property(balances, (b) =>
          suggestPayments(b).every(
            (p) => p.amount > 0 && p.from !== p.to && b[p.from]! < 0 && b[p.to]! > 0,
          ),
        ),
        RUNS,
      );
    });
  }

  it("finds the true minimum (matches an exhaustive search)", () => {
    fc.assert(
      fc.property(smallBalances, (b) => suggestPayments(b).length === exhaustiveMinimum(b)),
      RUNS,
    );
  });

  it("beats greedy where zero-sum subgroups exist", () => {
    // Greedy pairs the biggest amounts first: 700→… and needs 4 payments.
    // Optimal sees {+500, −500} and {+700, −300, −400} settle separately: 3.
    const b = { a: 700, b: 500, c: -500, d: -300, e: -400 };
    expect(suggestPayments(b)).toHaveLength(3);
    expect(suggestPaymentsGreedy(b).length).toBeGreaterThan(3);
    expect(Object.values(applyPayments(b, suggestPayments(b)))).toEqual([0, 0, 0, 0, 0]);
  });

  it("is deterministic and ignores input order", () => {
    fc.assert(
      fc.property(clusteredBalances, (b) => {
        const reversed = Object.fromEntries(Object.entries(b).reverse());
        return JSON.stringify(suggestPayments(b)) === JSON.stringify(suggestPayments(reversed));
      }),
      RUNS,
    );
  });

  it("falls back to greedy above the limit and still settles everyone", () => {
    const ids = Array.from(
      { length: OPTIMAL_LIMIT + 5 },
      (_, i) => `m${String(i).padStart(2, "0")}`,
    );
    const b = Object.fromEntries(
      ids.map((id, i) => [id, i < ids.length - 1 ? (i % 2 ? 300 : -200) : 0]),
    );
    b[ids.at(-1)!] = -Object.values(b).reduce((s, v) => s + v, 0);
    const payments = suggestPayments(b);
    expect(Object.values(applyPayments(b, payments)).every((v) => v === 0)).toBe(true);
    expect(payments.length).toBeLessThanOrEqual(nonZero(b) - 1);
  });

  it("returns nothing when everyone is settled, and refuses impossible input", () => {
    expect(suggestPayments({ a: 0, b: 0 })).toEqual([]);
    expect(suggestPayments({})).toEqual([]);
    expect(() => suggestPayments({ a: 100, b: -99 })).toThrow(SettleError);
    expect(() => suggestPayments({ a: 1.5, b: -1.5 })).toThrow(SettleError);
  });

  it("stays fast at the limit", () => {
    // Worst case for the subset programme: OPTIMAL_LIMIT people, all non-zero.
    const ids = Array.from({ length: OPTIMAL_LIMIT }, (_, i) => `p${String(i).padStart(2, "0")}`);
    const b = Object.fromEntries(ids.map((id, i) => [id, (i + 1) * 1_000 * (i % 2 ? -1 : 1)]));
    b[ids.at(-1)!]! -= Object.values(b).reduce((s, v) => s + v, 0);
    const started = performance.now();
    suggestPayments(b);
    expect(performance.now() - started).toBeLessThan(250);
  });
});
