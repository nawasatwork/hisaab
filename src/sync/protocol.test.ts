import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CURRENCIES } from "@/domain/currency";
import { PAYMENT_METHODS } from "@/domain/payments";
import { SPLIT_TYPES } from "@/domain/splits";
import { parsePullPage, parsePushResponse } from "./protocol";
import { pullPageSchema, pushResponseSchema } from "./schemas";

/**
 * The browser checks the server's responses with hand-written parsers, to
 * keep zod off a slow phone's start-up (ADR 0013). They must be exactly as
 * strict as the zod schemas the protocol is defined by: same yes/no on any
 * input, and the same output (unknown keys dropped) when yes.
 */

const day = fc
  .date({ min: new Date("2000-01-01"), max: new Date("2099-12-31"), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10));
const int = fc.integer({ min: -1_000_000_000, max: 1_000_000_000 });
const id = fc.uuid();

const member = fc.record({
  id,
  displayName: fc.string(),
  isMe: fc.boolean(),
  isGhost: fc.boolean(),
  hasLeft: fc.boolean(),
});

const expense = fc.record({
  id,
  version: fc.integer({ min: 1, max: 1000 }),
  description: fc.string(),
  amount: int,
  payerId: id,
  splitType: fc.constantFrom(...SPLIT_TYPES),
  spentOn: day,
  deleted: fc.boolean(),
  splits: fc.array(
    fc.record({ memberId: id, amount: int, weight: fc.option(int, { nil: null }) }),
    { maxLength: 4 },
  ),
  createdAt: fc.string(),
});

const payment = fc.record({
  id,
  version: fc.integer({ min: 1, max: 1000 }),
  fromId: id,
  toId: id,
  amount: int,
  settledOn: day,
  method: fc.option(fc.constantFrom(...PAYMENT_METHODS), { nil: null }),
  note: fc.option(fc.string(), { nil: null }),
  deleted: fc.boolean(),
  createdAt: fc.string(),
});

const pullPage = fc.record({
  v: int,
  currency: fc.constantFrom(...CURRENCIES),
  seq: fc.integer({ min: 0, max: 1_000_000 }),
  more: fc.boolean(),
  members: fc.array(member, { maxLength: 3 }),
  expenses: fc.array(expense, { maxLength: 3 }),
  payments: fc.array(payment, { maxLength: 3 }),
});

const pushResponse = fc.record(
  {
    v: int,
    results: fc.array(
      fc.oneof(
        fc.record({ opId: id, status: fc.constant("ok") }),
        fc.record({
          opId: id,
          status: fc.constant("rejected"),
          kind: fc.constantFrom("conflict", "stale", "invalid", "forbidden", "not_found"),
          error: fc.string(),
        }),
      ),
      { maxLength: 4 },
    ),
    stopped: fc.constant("rate_limited"),
  },
  { requiredKeys: ["v", "results"] },
);

/** Values that break things: wrong types, edge numbers, near-miss strings. */
const weird = fc.oneof(
  fc.anything(),
  fc.constantFrom(
    -0,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    2 ** 53,
    "",
    "2024-1-01",
    "not-a-uuid",
    "00000000-0000-0000-0000-000000000000",
    "123e4567-e89b-02d3-a456-426614174000", // version digit 0: not a UUID
    null,
    undefined,
    [],
    {},
  ),
);

type Path = (string | number)[];

/** Every path to a value inside `value`, including the root. */
function paths(value: unknown, at: Path = []): Path[] {
  const out: Path[] = [at];
  if (Array.isArray(value)) value.forEach((v, i) => out.push(...paths(v, [...at, i])));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) out.push(...paths(v, [...at, k]));
  }
  return out;
}

/** A copy of `value` with the thing at `path` replaced, deleted (undefined → delete), or a key added. */
function mutate(
  value: unknown,
  path: Path,
  replacement: unknown,
  mode: "set" | "delete" | "add",
): unknown {
  if (path.length === 0) return mode === "set" ? replacement : value;
  const copy = (Array.isArray(value) ? [...value] : { ...(value as object) }) as Record<
    string | number,
    unknown
  >;
  const [head, ...rest] = path as [string | number, ...Path];
  if (rest.length === 0) {
    if (mode === "delete") delete copy[head];
    else if (mode === "add") copy[`extra_${String(head)}`] = replacement;
    else copy[head] = replacement;
  } else {
    copy[head] = mutate(copy[head], rest, replacement, mode);
  }
  return copy;
}

function sameAsZod(
  hand: (v: unknown) => unknown,
  zod: { safeParse: (v: unknown) => { success: boolean; data?: unknown } },
  input: unknown,
) {
  const mine = hand(input);
  const theirs = zod.safeParse(input);
  expect(mine === null, JSON.stringify(input)).toBe(!theirs.success);
  if (theirs.success) expect(mine).toEqual(theirs.data);
}

const mutated = <T>(valid: fc.Arbitrary<T>) =>
  valid.chain((v) =>
    fc.record({
      value: fc.constant(v as unknown),
      path: fc.constantFrom(...paths(v)),
      replacement: weird,
      mode: fc.constantFrom("set", "set", "delete", "add") as fc.Arbitrary<
        "set" | "delete" | "add"
      >,
    }),
  );

describe("parsePullPage", () => {
  it("accepts every valid page, with zod's output", () => {
    fc.assert(fc.property(pullPage, (page) => sameAsZod(parsePullPage, pullPageSchema, page)));
  });

  it("agrees with zod on pages with one thing broken", () => {
    fc.assert(
      fc.property(mutated(pullPage), ({ value, path, replacement, mode }) =>
        sameAsZod(parsePullPage, pullPageSchema, mutate(value, path, replacement, mode)),
      ),
      { numRuns: 2000 },
    );
  });

  it("agrees on anything at all", () => {
    fc.assert(fc.property(weird, (v) => sameAsZod(parsePullPage, pullPageSchema, v)));
  });
});

describe("parsePushResponse", () => {
  it("accepts every valid response, with zod's output", () => {
    fc.assert(
      fc.property(pushResponse, (r) => sameAsZod(parsePushResponse, pushResponseSchema, r)),
    );
  });

  it("agrees with zod on responses with one thing broken", () => {
    fc.assert(
      fc.property(mutated(pushResponse), ({ value, path, replacement, mode }) =>
        sameAsZod(parsePushResponse, pushResponseSchema, mutate(value, path, replacement, mode)),
      ),
      { numRuns: 2000 },
    );
  });
});
