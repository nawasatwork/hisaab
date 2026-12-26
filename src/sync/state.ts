import type { Currency } from "@/domain/currency";
import { computeSplit, SplitError, splitWeights } from "@/domain/splits";
import type { Balance, ExpenseSummary, Ledger, PaymentSummary } from "@/server/ledger";
import {
  opSubject,
  type ExpenseRecord,
  type Op,
  type PaymentRecord,
  type PullPage,
  type RejectKind,
  type SyncMember,
} from "./protocol";

/**
 * What a device knows about one group, and how the screen is worked out from
 * it (ADR 0012). Pure: no storage, no network, no clock. The engine and the
 * simulator both drive these functions.
 *
 *   confirmed  the server's records, as of `seq`
 *   outbox     changes made here and not yet confirmed, in the order made
 *   screen     confirmed + outbox replayed on top → balances, activity
 */

export type GroupSnapshot = {
  groupId: string;
  currency: Currency;
  /** The last ledger event this device has applied: the pull cursor. */
  seq: number;
  members: SyncMember[];
  expenses: Record<string, ExpenseRecord>;
  payments: Record<string, PaymentRecord>;
};

export type OutboxStatus =
  /** Waiting to be sent (or sent, with no answer yet). */
  | "pending"
  /** The server accepted it; dropped once a pull has brought the confirmed record. */
  | "done"
  /** The server refused it: shown as "needs your attention", never sent again as is. */
  | "failed";

export type OutboxItem = {
  /** Insertion order: ops go to the server in this order. */
  n: number;
  groupId: string;
  op: Op;
  status: OutboxStatus;
  /** When it was made here (ms). Orders new rows among the day's activity. */
  madeAt: number;
  problem?: { kind: RejectKind; error: string };
};

/* ------------------------------------------------------------ confirmed */

/**
 * Merge one pull page. A record only ever moves forward: an older or equal
 * version never replaces a newer one, so a page applied twice, late, or out
 * of order changes nothing it shouldn't.
 */
export function applyPage(
  snapshot: GroupSnapshot | null,
  groupId: string,
  page: PullPage,
): GroupSnapshot {
  const expenses = { ...snapshot?.expenses };
  for (const record of page.expenses) {
    const known = expenses[record.id];
    if (!known || record.version > known.version) expenses[record.id] = record;
  }
  const payments = { ...snapshot?.payments };
  for (const record of page.payments) {
    const known = payments[record.id];
    if (!known || record.version > known.version) payments[record.id] = record;
  }
  return {
    groupId,
    currency: page.currency,
    seq: Math.max(snapshot?.seq ?? 0, page.seq),
    members: page.members,
    expenses,
    payments,
  };
}

/* ---------------------------------------------------------------- outbox */

/** The version an op produces, if it's accepted. */
export function versionAfter(op: Op): number {
  switch (op.kind) {
    case "expense.save":
    case "payment.save":
      return (op.input.expectedVersion ?? 0) + 1;
    case "expense.delete":
    case "payment.delete":
      return op.expectedVersion + 1;
  }
}

/**
 * The record an op would produce, given what's known about it now. Null if
 * it can't be shown (a split that no longer works, an edit of something
 * unknown); the server will decide.
 */
function projectExpense(
  op: Op,
  known: ExpenseRecord | undefined,
  madeAt: number,
): ExpenseRecord | null {
  if (op.kind === "expense.delete") {
    return known ? { ...known, version: op.expectedVersion + 1, deleted: true } : null;
  }
  if (op.kind !== "expense.save") return null;
  const e = op.input;
  let allocation: Record<string, number>;
  try {
    allocation = computeSplit(e.amount, e.split);
  } catch (error) {
    if (error instanceof SplitError) return null;
    throw error;
  }
  const members = Object.keys(allocation);
  const weights = splitWeights(e.split, members);
  return {
    id: e.expenseId,
    version: (e.expectedVersion ?? 0) + 1,
    description: e.description,
    amount: e.amount,
    payerId: e.payerId,
    splitType: e.split.type,
    spentOn: e.spentOn,
    deleted: false,
    splits: members.map((m, i) => ({
      memberId: m,
      amount: allocation[m]!,
      weight: weights ? weights[i]! : null,
    })),
    createdAt: new Date(madeAt).toISOString(),
  };
}

function projectPayment(
  op: Op,
  known: PaymentRecord | undefined,
  madeAt: number,
): PaymentRecord | null {
  if (op.kind === "payment.delete") {
    return known ? { ...known, version: op.expectedVersion + 1, deleted: true } : null;
  }
  if (op.kind !== "payment.save") return null;
  const p = op.input;
  return {
    id: p.paymentId,
    version: (p.expectedVersion ?? 0) + 1,
    fromId: p.fromId,
    toId: p.toId,
    amount: p.amount,
    settledOn: p.settledOn,
    method: p.method,
    note: p.note,
    deleted: false,
    createdAt: new Date(madeAt).toISOString(),
  };
}

export type Overlaid = {
  expenses: Record<string, ExpenseRecord>;
  payments: Record<string, PaymentRecord>;
  /** Records showing a change that isn't confirmed yet. */
  pendingIds: Set<string>;
};

/**
 * Replay the outbox on top of the confirmed records, in order. An op whose
 * version the confirmed record already has (or passed) is skipped: either
 * it's been confirmed, or someone else's change got there first and the
 * server will refuse this one. Refused ops aren't replayed at all: they're
 * shown as problems, and never count towards balances.
 */
export function overlay(snapshot: GroupSnapshot | null, outbox: readonly OutboxItem[]): Overlaid {
  const expenses = { ...snapshot?.expenses };
  const payments = { ...snapshot?.payments };
  const confirmedVersion = (type: "expense" | "payment", id: string) =>
    (type === "expense" ? snapshot?.expenses[id] : snapshot?.payments[id])?.version ?? 0;
  const pendingIds = new Set<string>();

  for (const item of [...outbox].sort((a, b) => a.n - b.n)) {
    if (item.status === "failed") continue;
    const subject = opSubject(item.op);
    if (versionAfter(item.op) <= confirmedVersion(subject.type, subject.id)) continue;
    if (subject.type === "expense") {
      const next = projectExpense(item.op, expenses[subject.id], item.madeAt);
      if (next && next.version > (expenses[subject.id]?.version ?? 0)) {
        expenses[subject.id] = next;
        pendingIds.add(subject.id);
      }
    } else {
      const next = projectPayment(item.op, payments[subject.id], item.madeAt);
      if (next && next.version > (payments[subject.id]?.version ?? 0)) {
        payments[subject.id] = next;
        pendingIds.add(subject.id);
      }
    }
  }
  return { expenses, payments, pendingIds };
}

/**
 * The changes this device has made that the screen counts but the confirmed
 * copy doesn't have yet. A payment recorded from a suggestion sends them, so
 * the server doesn't mistake them for someone else's change (drizzle/0011).
 */
export function queuedChanges(
  snapshot: GroupSnapshot | null,
  outbox: readonly OutboxItem[],
): { id: string; version: number }[] {
  const { expenses, payments, pendingIds } = overlay(snapshot, outbox);
  return [...pendingIds].map((id) => ({ id, version: (expenses[id] ?? payments[id])!.version }));
}

/* ---------------------------------------------------------------- screen */

/**
 * Balances exactly as app.group_balances works them out: paid − owed + sent
 * − received per member, over the latest version of each record, deleted
 * ones left out. Always sums to zero.
 */
export function memberTotals(
  members: readonly SyncMember[],
  expenses: Iterable<ExpenseRecord>,
  payments: Iterable<PaymentRecord>,
): Map<string, { paid: number; owed: number; balance: number }> {
  const totals = new Map(members.map((m) => [m.id, { paid: 0, owed: 0, balance: 0 }]));
  const at = (id: string) => {
    let entry = totals.get(id);
    if (!entry) totals.set(id, (entry = { paid: 0, owed: 0, balance: 0 }));
    return entry;
  };
  for (const e of expenses) {
    if (e.deleted) continue;
    at(e.payerId).paid += e.amount;
    for (const s of e.splits) at(s.memberId).owed += s.amount;
  }
  for (const entry of totals.values()) entry.balance = entry.paid - entry.owed;
  for (const p of payments) {
    if (p.deleted) continue;
    at(p.fromId).balance += p.amount;
    at(p.toId).balance -= p.amount;
  }
  return totals;
}

const newestFirst =
  <T extends { createdAt: string }>(day: (r: T) => string) =>
  (a: T, b: T) => {
    const da = day(a);
    const db = day(b);
    if (da !== db) return da < db ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  };

/**
 * How many activity rows the group screen shows before "Show earlier", and
 * so how many recent expenses and payments the server's first render sends
 * (ADR 0013). Rows cost the most on a slow phone, and they grow with every
 * expense; the device copy holds the rest.
 */
export const ACTIVITY_PAGE = 50;

export type DeviceLedger = Ledger & {
  pendingIds: Set<string>;
  /** Refused changes, oldest first. */
  problems: OutboxItem[];
};

/**
 * The group screen's data, worked out on the device. The same shape the
 * server renders first (getLedger), so the screen can switch from one to the
 * other without a flicker.
 */
export function deriveLedger(snapshot: GroupSnapshot, outbox: readonly OutboxItem[]): DeviceLedger {
  const { expenses, payments, pendingIds } = overlay(snapshot, outbox);
  const members = snapshot.members;
  const me = members.find((m) => m.isMe);
  const liveExpenses = Object.values(expenses).filter((e) => !e.deleted);
  const livePayments = Object.values(payments).filter((p) => !p.deleted);

  const totals = memberTotals(members, liveExpenses, livePayments);
  const balances: Balance[] = members
    .map((m) => ({ ...m, ...totals.get(m.id)! }))
    // Someone who left with nothing outstanding is just history.
    .filter((b) => !b.hasLeft || b.balance !== 0)
    .sort((a, b) => b.balance - a.balance || a.displayName.localeCompare(b.displayName));

  const expenseList: ExpenseSummary[] = liveExpenses
    .sort(newestFirst((e) => e.spentOn))
    .map((e) => ({
      id: e.id,
      version: e.version,
      description: e.description,
      amount: e.amount,
      payerId: e.payerId,
      spentOn: e.spentOn,
      myShare: e.splits.find((s) => s.memberId === me?.id)?.amount ?? 0,
      edited: e.version > 1,
    }));
  const paymentList: PaymentSummary[] = livePayments
    .sort(newestFirst((p) => p.settledOn))
    .map((p) => ({
      id: p.id,
      version: p.version,
      fromId: p.fromId,
      toId: p.toId,
      amount: p.amount,
      settledOn: p.settledOn,
      method: p.method,
      note: p.note,
      edited: p.version > 1,
    }));

  return {
    currency: snapshot.currency,
    seq: snapshot.seq,
    members,
    balances,
    expenses: expenseList,
    payments: paymentList,
    pendingIds,
    problems: outbox.filter((i) => i.status === "failed").sort((a, b) => a.n - b.n),
  };
}
