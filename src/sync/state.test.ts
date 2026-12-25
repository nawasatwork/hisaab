import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ExpenseRecord, Op, PullPage, SyncMember } from "./protocol";
import { applyPage, deriveLedger, overlay, type GroupSnapshot, type OutboxItem } from "./state";

const G = "00000000-0000-4000-8000-000000000000";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const E = "00000000-0000-4000-8000-0000000000e1";

const members: SyncMember[] = [
  { id: A, displayName: "Ayesha", isMe: true, isGhost: false, hasLeft: false },
  { id: B, displayName: "Bilal", isMe: false, isGhost: false, hasLeft: false },
  { id: C, displayName: "Hamza", isMe: false, isGhost: false, hasLeft: true },
];

const expense = (
  version: number,
  amount: number,
  extra: Partial<ExpenseRecord> = {},
): ExpenseRecord => ({
  id: E,
  version,
  description: "Chai",
  amount,
  payerId: A,
  splitType: "equal",
  spentOn: "2026-12-24",
  deleted: false,
  splits: [
    { memberId: A, amount: amount - Math.floor(amount / 2), weight: 1 },
    { memberId: B, amount: Math.floor(amount / 2), weight: 1 },
  ],
  createdAt: "2026-12-24T10:00:00.000Z",
  ...extra,
});

const page = (seq: number, expenses: ExpenseRecord[]): PullPage => ({
  v: 1,
  currency: "PKR",
  seq,
  more: false,
  members,
  expenses,
  payments: [],
});

const empty: GroupSnapshot = {
  groupId: G,
  currency: "PKR",
  seq: 0,
  members,
  expenses: {},
  payments: {},
};

const save = (
  n: number,
  expectedVersion: number | null,
  amount: number,
  status: OutboxItem["status"] = "pending",
): OutboxItem => ({
  n,
  groupId: G,
  status,
  madeAt: Date.parse("2026-12-24T12:00:00Z"),
  op: {
    opId: `00000000-0000-4000-8000-00000000010${n}`,
    kind: "expense.save",
    input: {
      groupId: G,
      expenseId: E,
      expectedVersion,
      description: "Chai",
      amount,
      payerId: A,
      spentOn: "2026-12-24",
      split: { type: "equal", members: [A, B] },
    },
  } satisfies Op,
});

describe("applyPage", () => {
  it("only ever moves a record forward, whatever order pages arrive in", () => {
    fc.assert(
      fc.property(fc.shuffledSubarray([1, 2, 3, 4], { minLength: 1 }), (versions) => {
        let snapshot: GroupSnapshot | null = null;
        for (const v of versions) snapshot = applyPage(snapshot, G, page(v, [expense(v, v * 100)]));
        const top = Math.max(...versions);
        expect(snapshot!.expenses[E]!.version).toBe(top);
        expect(snapshot!.seq).toBe(top);
      }),
    );
  });

  it("changes nothing when the same page is applied twice", () => {
    const once = applyPage(null, G, page(2, [expense(2, 500)]));
    expect(applyPage(once, G, page(2, [expense(2, 500)]))).toEqual(once);
  });
});

describe("overlay", () => {
  it("shows a queued new expense, marked pending", () => {
    const { expenses, pendingIds } = overlay(empty, [save(1, null, 900)]);
    expect(expenses[E]).toMatchObject({ version: 1, amount: 900 });
    expect(pendingIds.has(E)).toBe(true);
  });

  it("replays a chain made offline: add, edit, edit, delete", () => {
    const items = [save(1, null, 900), save(2, 1, 1000), save(3, 2, 1100)];
    expect(overlay(empty, items).expenses[E]).toMatchObject({ version: 3, amount: 1100 });
    const deleted: OutboxItem = {
      ...save(4, 3, 0),
      op: {
        opId: "00000000-0000-4000-8000-000000000199",
        kind: "expense.delete",
        expenseId: E,
        expectedVersion: 3,
      },
    };
    expect(overlay(empty, [...items, deleted]).expenses[E]).toMatchObject({
      version: 4,
      deleted: true,
    });
  });

  it("skips a change the confirmed copy already has, or that someone else got to first", () => {
    const confirmed = applyPage(null, G, page(2, [expense(2, 700)]));
    const { expenses, pendingIds } = overlay(confirmed, [save(1, 1, 999)]);
    expect(expenses[E]!.amount).toBe(700);
    expect(pendingIds.size).toBe(0);
  });

  it("never counts a refused change", () => {
    expect(overlay(empty, [save(1, null, 900, "failed")]).expenses[E]).toBeUndefined();
  });
});

describe("deriveLedger", () => {
  it("works out balances that sum to zero, the viewer's share, and hides settled leavers", () => {
    const snapshot = applyPage(null, G, page(1, [expense(1, 901)]));
    const ledger = deriveLedger(snapshot, []);
    expect(ledger.balances.map((b) => [b.displayName, b.balance])).toEqual([
      ["Ayesha", 450],
      ["Bilal", -450],
    ]);
    expect(ledger.expenses[0]!.myShare).toBe(451);
    expect(ledger.balances.reduce((s, b) => s + b.balance, 0)).toBe(0);
  });

  it("includes payments and queued changes, and lists refusals as problems", () => {
    const snapshot: GroupSnapshot = {
      ...applyPage(null, G, page(1, [expense(1, 1000)])),
      payments: {
        p1: {
          id: "p1",
          version: 1,
          fromId: B,
          toId: A,
          amount: 500,
          settledOn: "2026-12-24",
          method: null,
          note: null,
          deleted: false,
          createdAt: "2026-12-24T11:00:00.000Z",
        },
      },
    };
    const refused: OutboxItem = {
      ...save(2, 1, 5),
      status: "failed",
      problem: { kind: "conflict", error: "x" },
    };
    const ledger = deriveLedger(snapshot, [refused]);
    expect(ledger.balances.every((b) => b.balance === 0)).toBe(true);
    expect(ledger.problems).toEqual([refused]);
    expect(ledger.pendingIds.size).toBe(0);
  });

  it("lists newest first: by day, then by when it was written", () => {
    const older = { ...expense(1, 100), id: "x1", spentOn: "2026-12-23" };
    const early = { ...expense(1, 100), id: "x2", createdAt: "2026-12-24T08:00:00.000Z" };
    const late = { ...expense(1, 100), id: "x3", createdAt: "2026-12-24T09:00:00.000Z" };
    const snapshot = applyPage(null, G, page(3, [older, early, late]));
    expect(deriveLedger(snapshot, []).expenses.map((e) => e.id)).toEqual(["x3", "x2", "x1"]);
  });
});
