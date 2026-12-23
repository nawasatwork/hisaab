/**
 * Debt simplification (ADR 0010): turn balances into the fewest payments
 * that bring everyone to zero.
 *
 * Balances: member id → paisa, positive = is owed, negative = owes; they sum
 * to zero. A settlement of n people with non-zero balances needs at most
 * n − 1 payments (each payment can zero at least one person, the last zeroes
 * two). It can need fewer: if the people split into k groups whose balances
 * each sum to zero, every group settles on its own, with n − k payments in
 * all. The minimum is exactly n − k for the largest such k. Finding it is
 * NP-hard in general, but a group of friends is small, so:
 *
 *   ≤ OPTIMAL_LIMIT people with non-zero balances → exact minimum, by a
 *     dynamic programme over subsets (2^n states);
 *   more → greedy (largest debtor pays largest creditor), ≤ n − 1 payments.
 *
 * Everything is integer paisa and deterministic: ties break by member id.
 */

export type Payment = { from: string; to: string; amount: number };

/** 2^15 = 32,768 subsets: well under a millisecond-scale budget per call. */
export const OPTIMAL_LIMIT = 15;

export class SettleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettleError";
  }
}

type Entry = { id: string; balance: number };

const byId = (a: Entry, b: Entry) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function nonZeroEntries(balances: Record<string, number>): Entry[] {
  let sum = 0;
  const entries: Entry[] = [];
  for (const [id, balance] of Object.entries(balances)) {
    if (!Number.isSafeInteger(balance)) {
      throw new SettleError("Balances must be whole paisa.");
    }
    sum += balance;
    if (balance !== 0) entries.push({ id, balance });
  }
  if (sum !== 0) throw new SettleError("Balances must sum to zero.");
  return entries.sort(byId);
}

/**
 * Settle a set of people whose balances sum to zero by always matching the
 * person who owes the most with the person owed the most. Each step zeroes at
 * least one of them, so it takes at most (people − 1) payments.
 */
function greedySettle(entries: Entry[]): Payment[] {
  const creditors = entries.filter((e) => e.balance > 0).map((e) => ({ ...e }));
  const debtors = entries.filter((e) => e.balance < 0).map((e) => ({ ...e }));
  const largestFirst = (a: Entry, b: Entry) =>
    Math.abs(b.balance) - Math.abs(a.balance) || byId(a, b);
  const payments: Payment[] = [];
  for (;;) {
    creditors.sort(largestFirst);
    debtors.sort(largestFirst);
    const creditor = creditors[0];
    const debtor = debtors[0];
    if (!creditor || !debtor || creditor.balance === 0) break;
    const amount = Math.min(creditor.balance, -debtor.balance);
    payments.push({ from: debtor.id, to: creditor.id, amount });
    creditor.balance -= amount;
    debtor.balance += amount;
    if (creditor.balance === 0) creditors.shift();
    if (debtor.balance === 0) debtors.shift();
  }
  return payments;
}

/**
 * Split people into the largest number of groups that each sum to zero.
 *
 * dp[mask] = the most zero-sum "cut points" reachable when the people in
 * `mask` are added one at a time; adding the last person of a zero-sum group
 * makes the running sum zero again. dp[all] is the largest k. Walking back
 * through the choices gives an order of people whose running sum returns to
 * zero exactly k times; cutting there gives the groups.
 */
function zeroSumGroups(entries: Entry[]): Entry[][] {
  const n = entries.length;
  const full = (1 << n) - 1;
  const sum = new Float64Array(1 << n);
  const dp = new Int8Array(1 << n);
  for (let mask = 1; mask <= full; mask++) {
    const low = mask & -mask;
    const i = 31 - Math.clz32(low);
    sum[mask] = sum[mask ^ low]! + entries[i]!.balance;
    let best = 0;
    for (let rest = mask; rest; rest &= rest - 1) {
      const bit = rest & -rest;
      const candidate = dp[mask ^ bit]!;
      if (candidate > best) best = candidate;
    }
    dp[mask] = best + (sum[mask] === 0 ? 1 : 0);
  }

  // Walk back from everyone: repeatedly remove the person (lowest index on
  // ties, for determinism) whose removal keeps the best count.
  const removalOrder: number[] = [];
  let mask = full;
  while (mask) {
    const target = dp[mask]! - (sum[mask] === 0 ? 1 : 0);
    let chosen = -1;
    for (let i = 0; i < n; i++) {
      const bit = 1 << i;
      if (mask & bit && dp[mask ^ bit] === target) {
        chosen = i;
        break;
      }
    }
    removalOrder.push(chosen);
    mask ^= 1 << chosen;
  }

  // Added in reverse removal order; cut each time the running sum hits zero.
  const groups: Entry[][] = [];
  let current: Entry[] = [];
  let running = 0;
  for (const i of removalOrder.reverse()) {
    current.push(entries[i]!);
    running += entries[i]!.balance;
    if (running === 0) {
      groups.push(current);
      current = [];
    }
  }
  return groups;
}

const largestPaymentFirst = (a: Payment, b: Payment) =>
  b.amount - a.amount || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1);

/** The fewest payments that settle everyone (exact up to OPTIMAL_LIMIT people). */
export function suggestPayments(balances: Record<string, number>): Payment[] {
  const entries = nonZeroEntries(balances);
  if (entries.length === 0) return [];
  const payments =
    entries.length <= OPTIMAL_LIMIT
      ? zeroSumGroups(entries).flatMap((group) => greedySettle(group))
      : greedySettle(entries);
  return payments.sort(largestPaymentFirst);
}

/** Greedy only, exported for comparison in tests and the explain-back doc. */
export function suggestPaymentsGreedy(balances: Record<string, number>): Payment[] {
  return greedySettle(nonZeroEntries(balances)).sort(largestPaymentFirst);
}

/** Balances after making the payments: what the tests check reaches zero. */
export function applyPayments(
  balances: Record<string, number>,
  payments: Payment[],
): Record<string, number> {
  const result = { ...balances };
  for (const { from, to, amount } of payments) {
    result[from] = (result[from] ?? 0) + amount;
    result[to] = (result[to] ?? 0) - amount;
  }
  return result;
}
