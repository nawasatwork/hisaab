import { describe, expect, it } from "vitest";
import type { ExpenseRecord, Op, PaymentRecord } from "@/sync/protocol";
import type { OutboxItem, Overlaid } from "@/sync/state";
import { describeProblem } from "./problem-copy";

const E = "00000000-0000-4000-8000-0000000000e1";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const names = (id: string) => (id === A ? "Ayesha" : "Bilal");

const lunch = (extra: Partial<ExpenseRecord> = {}): ExpenseRecord => ({
  id: E,
  version: 2,
  description: "Lunch",
  amount: 150_000,
  payerId: A,
  splitType: "equal",
  spentOn: "2026-12-24",
  deleted: false,
  splits: [],
  createdAt: "",
  ...extra,
});

const records = (expense?: ExpenseRecord, payment?: PaymentRecord): Overlaid => ({
  expenses: expense ? { [expense.id]: expense } : {},
  payments: payment ? { [payment.id]: payment } : {},
  pendingIds: new Set(),
});

const refused = (op: Op, kind: "conflict" | "stale" | "forbidden" | "invalid"): OutboxItem => ({
  n: 1,
  groupId: "g",
  op,
  status: "failed",
  madeAt: 0,
  problem: { kind, error: "The server said no." },
});

const edit: Op = {
  opId: "00000000-0000-4000-8000-000000000001",
  kind: "expense.save",
  input: {
    groupId: "00000000-0000-4000-8000-000000000000",
    expenseId: E,
    expectedVersion: 1,
    description: "Lunch",
    amount: 120_000,
    payerId: A,
    spentOn: "2026-12-24",
    split: { type: "equal", members: [A, B] },
  },
};

describe("describeProblem", () => {
  it("offers to redo an edit someone beat you to, or keep theirs", () => {
    const copy = describeProblem(refused(edit, "conflict"), records(lunch()), names, "PKR");
    expect(copy.title).toBe("Your edit to “Lunch” wasn't saved");
    expect(copy.actions).toEqual(["edit-again", "discard"]);
    expect(copy.discardLabel).toBe("Keep their version");
  });

  it("only dismisses an edit of something deleted meanwhile", () => {
    const copy = describeProblem(
      refused(edit, "conflict"),
      records(lunch({ deleted: true })),
      names,
      "PKR",
    );
    expect(copy.body).toMatch(/deleted/);
    expect(copy.actions).toEqual(["discard"]);
  });

  it("offers to delete anyway, or keep it, when the expense changed first", () => {
    const op: Op = { opId: edit.opId, kind: "expense.delete", expenseId: E, expectedVersion: 1 };
    const copy = describeProblem(refused(op, "conflict"), records(lunch()), names, "PKR");
    expect(copy.actions).toEqual(["delete-anyway", "discard"]);
    expect(copy.discardLabel).toBe("Keep it");
  });

  it("explains an out-of-date suggestion, with who, whom and how much", () => {
    const op: Op = {
      opId: edit.opId,
      kind: "payment.save",
      input: {
        groupId: "00000000-0000-4000-8000-000000000000",
        paymentId: "00000000-0000-4000-8000-0000000000p1".replace("p", "a"),
        expectedVersion: null,
        basedOnSeq: 4,
        expectedChanges: [],
        fromId: B,
        toId: A,
        amount: 50_000,
        settledOn: "2026-12-24",
        method: null,
        note: null,
      },
    };
    const copy = describeProblem(refused(op, "stale"), records(), names, "PKR");
    expect(copy.title).toBe("A payment wasn't recorded");
    expect(copy.body).toMatch(/^Bilal paid Ayesha Rs\s?500/);
    expect(copy.actions).toEqual(["record-anyway", "discard"]);
  });

  it("offers nothing but dismiss after losing access to the group", () => {
    const copy = describeProblem(refused(edit, "forbidden"), records(lunch()), names, "PKR");
    expect(copy.actions).toEqual(["discard"]);
    expect(copy.body).toBe("The server said no.");
  });
});
