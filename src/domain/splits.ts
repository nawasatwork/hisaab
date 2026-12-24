/**
 * Split maths (ADR 0009). Pure and exact: integer paisa in, integer paisa
 * out, and the parts always sum to the total. No floating point anywhere.
 *
 * Leftover paisa use the largest-remainder (Hamilton) method: everyone gets
 * the rounded-down share; the few paisa left over go one each to the people
 * whose exact share was cut the most, ties broken by member id. Deterministic,
 * and nobody ends up more than 1 paisa above their exact share.
 */

/** Rs 10 crore. Far above any shared expense; keeps sums well inside safe integers. */
export const MAX_EXPENSE_PAISA = 10_000_000_000;
/** Percentages are entered to 2 decimals: 100.00% = 10,000 basis points. */
export const FULL_PERCENT_BP = 10_000;

export type SplitSpec =
  | { type: "equal"; members: readonly string[] }
  /** Positive whole shares, e.g. { a: 2, b: 1 } for "a pays double". */
  | { type: "shares"; shares: Record<string, number> }
  /** Basis points (1% = 100), summing to exactly 10,000. */
  | { type: "percentages"; basisPoints: Record<string, number> }
  /** Paisa per person, summing to exactly the total. */
  | { type: "exact"; amounts: Record<string, number> };

export type SplitType = SplitSpec["type"];
export const SPLIT_TYPES = [
  "equal",
  "shares",
  "percentages",
  "exact",
] as const satisfies readonly SplitType[];

export type SplitErrorCode =
  | "invalid_total"
  | "no_members"
  | "duplicate_member"
  | "invalid_weight"
  | "percent_sum"
  | "exact_sum";

export class SplitError extends Error {
  constructor(
    readonly code: SplitErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SplitError";
  }
}

/** Member id → paisa, with keys in ascending member-id order. */
export type Allocation = Record<string, number>;

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function assertTotal(total: number) {
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_EXPENSE_PAISA) {
    throw new SplitError("invalid_total", "The amount must be between Rs 0.01 and Rs 10 crore.");
  }
}

function assertPositiveInts(entries: [string, number][], what: string, min = 1) {
  if (entries.length === 0) throw new SplitError("no_members", "Choose at least one person.");
  for (const [, weight] of entries) {
    if (!Number.isSafeInteger(weight) || weight < min) {
      throw new SplitError(
        "invalid_weight",
        min === 0
          ? `Each ${what} must be zero or more, in whole paisa.`
          : `Each ${what} must be a whole number above zero.`,
      );
    }
  }
}

/**
 * The exact core: split `total` in proportion to integer weights.
 * share_i = total × w_i ÷ W, as quotient + remainder, in bigint so no
 * intermediate can overflow or round.
 */
export function allocateByWeights(total: number, weights: Record<string, number>): Allocation {
  assertTotal(total);
  const entries = Object.entries(weights).sort(([a], [b]) => byId(a, b));
  assertPositiveInts(entries, "weight");

  const T = BigInt(total);
  const W = entries.reduce((sum, [, w]) => sum + BigInt(w), 0n);
  const parts = entries.map(([id, w]) => {
    const exact = T * BigInt(w);
    return { id, base: exact / W, remainder: exact % W };
  });

  let leftover = T - parts.reduce((sum, p) => sum + p.base, 0n);
  // Largest remainder first; equal remainders by member id (already sorted,
  // and Array.prototype.sort is stable).
  const order = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of order) {
    if (leftover === 0n) break;
    part.base += 1n;
    leftover -= 1n;
  }

  const result: Allocation = {};
  for (const p of parts) result[p.id] = Number(p.base);
  return result;
}

function fromList(members: readonly string[]): Record<string, number> {
  const unique = new Set(members);
  if (unique.size !== members.length) {
    throw new SplitError("duplicate_member", "Someone is listed twice.");
  }
  return Object.fromEntries(members.map((m) => [m, 1]));
}

/** Split `total` paisa according to `spec`. Throws SplitError for invalid input. */
export function computeSplit(total: number, spec: SplitSpec): Allocation {
  switch (spec.type) {
    case "equal":
      return allocateByWeights(total, fromList(spec.members));
    case "shares":
      return allocateByWeights(total, spec.shares);
    case "percentages": {
      const entries = Object.entries(spec.basisPoints);
      assertPositiveInts(entries, "percentage");
      const sum = entries.reduce((s, [, bp]) => s + bp, 0);
      if (sum !== FULL_PERCENT_BP) {
        throw new SplitError("percent_sum", "Percentages must add up to exactly 100%.");
      }
      return allocateByWeights(total, spec.basisPoints);
    }
    case "exact": {
      assertTotal(total);
      const entries = Object.entries(spec.amounts).sort(([a], [b]) => byId(a, b));
      // Zero is allowed here: an equal split of Rs 0.01 between two people
      // legitimately gives one of them 0, and that must round-trip.
      assertPositiveInts(entries, "amount", 0);
      const sum = entries.reduce((s, [, paisa]) => s + paisa, 0);
      if (sum !== total) {
        throw new SplitError("exact_sum", "The amounts must add up to the total.");
      }
      return Object.fromEntries(entries);
    }
  }
}

/**
 * The input that produced each share, as the database stores it next to the
 * share: 1 for equal, the shares, or the basis points; null for exact.
 * `members` in allocation order (ascending id).
 */
export function splitWeights(spec: SplitSpec, members: readonly string[]): number[] | null {
  switch (spec.type) {
    case "equal":
      return members.map(() => 1);
    case "shares":
      return members.map((m) => spec.shares[m]!);
    case "percentages":
      return members.map((m) => spec.basisPoints[m]!);
    case "exact":
      return null;
  }
}

/* -------------------------------------------------------------- balances */

export type LedgerEntry = { payerId: string; amount: number; splits: Allocation };

/**
 * Net balance per member: positive = the group owes them, negative = they
 * owe the group. Always sums to zero (each expense adds `amount` to the payer
 * and subtracts parts that sum to `amount`).
 */
export function computeBalances(entries: LedgerEntry[]): Record<string, number> {
  const balances: Record<string, number> = {};
  for (const { payerId, amount, splits } of entries) {
    balances[payerId] = (balances[payerId] ?? 0) + amount;
    for (const [member, owed] of Object.entries(splits)) {
      balances[member] = (balances[member] ?? 0) - owed;
    }
  }
  return balances;
}
