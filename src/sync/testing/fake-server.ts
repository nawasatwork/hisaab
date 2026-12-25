import { computeSplit, splitWeights } from "@/domain/splits";
import {
  SYNC_PROTOCOL,
  type ExpenseInput,
  type ExpenseRecord,
  type Op,
  type OpResult,
  type PaymentInput,
  type PaymentRecord,
  type PullPage,
  type SyncMember,
} from "../protocol";

/**
 * An in-memory server for the sync simulator. It follows the database's
 * rules as written in drizzle/*.sql (gapless per-group seq, versions, the
 * expected-version check, retries recognised by content, the stale-payment
 * check), so the simulator tests the device engine against the same
 * contract the real server keeps. tests/integration/sync.test.ts checks the
 * real server against the same expectations.
 *
 * Unlike the real server, it also records which op wrote each version: the
 * simulator's ground truth for "applied exactly once".
 */

type Versioned<T> = T & { author: string; writtenBy: string };

/** The record without the simulator's bookkeeping. */
function strip<T>(versioned: Versioned<T>): T {
  const record: Partial<Versioned<T>> = { ...versioned };
  delete record.author;
  delete record.writtenBy;
  return record as T;
}

export type FakeMember = { id: string; userId: string; displayName: string };

export class FakeServer {
  seq = 0;
  private events: { seq: number; type: "expense" | "payment"; id: string; version: number }[] = [];
  readonly expenses = new Map<string, Versioned<ExpenseRecord>[]>();
  readonly payments = new Map<string, Versioned<PaymentRecord>[]>();
  /** opId → how many versions it wrote. More than 1 is a double apply. */
  readonly writes = new Map<string, number>();

  constructor(
    readonly groupId: string,
    readonly members: FakeMember[],
  ) {}

  private memberOf(userId: string) {
    return this.members.find((m) => m.userId === userId)!;
  }

  private append<T extends { id: string; version: number }>(
    table: Map<string, Versioned<T>[]>,
    type: "expense" | "payment",
    record: T,
    author: string,
    opId: string,
  ) {
    const versions = table.get(record.id) ?? [];
    versions.push({ ...record, author, writtenBy: opId });
    table.set(record.id, versions);
    this.seq += 1;
    this.events.push({ seq: this.seq, type, id: record.id, version: record.version });
    this.writes.set(opId, (this.writes.get(opId) ?? 0) + 1);
  }

  apply(userId: string, op: Op): OpResult {
    const me = this.memberOf(userId).id;
    const refuse = (kind: "conflict" | "stale" | "not_found", error: string): OpResult => ({
      opId: op.opId,
      status: "rejected",
      kind,
      error,
    });
    const ok: OpResult = { opId: op.opId, status: "ok" };

    switch (op.kind) {
      case "expense.save": {
        const e = op.input;
        const versions = this.expenses.get(e.expenseId);
        const content = expenseContent(e);
        if (e.expectedVersion === null) {
          if (versions) {
            return sameExpense(versions[0]!, content) ? ok : refuse("conflict", "id reused");
          }
          this.append(
            this.expenses,
            "expense",
            { ...content, id: e.expenseId, version: 1, deleted: false, createdAt: "" },
            me,
            op.opId,
          );
          return ok;
        }
        if (!versions) return refuse("not_found", "Expense not found.");
        const latest = versions[versions.length - 1]!;
        // A retry of an edit that already landed, even if others followed it
        // (drizzle/0010), or nothing changed.
        const landed = versions[e.expectedVersion];
        if (landed && !landed.deleted && landed.author === me && sameExpense(landed, content))
          return ok;
        if (latest.version === e.expectedVersion && !latest.deleted && sameExpense(latest, content))
          return ok;
        if (latest.deleted) return refuse("conflict", "this expense was deleted");
        if (latest.version !== e.expectedVersion)
          return refuse("conflict", "someone else changed this expense");
        this.append(
          this.expenses,
          "expense",
          {
            ...content,
            id: e.expenseId,
            version: latest.version + 1,
            deleted: false,
            createdAt: "",
          },
          me,
          op.opId,
        );
        return ok;
      }
      case "expense.delete": {
        const versions = this.expenses.get(op.expenseId);
        if (!versions) return refuse("not_found", "Expense not found.");
        const latest = versions[versions.length - 1]!;
        if (latest.deleted) {
          if (latest.version === op.expectedVersion + 1 && latest.author === me) return ok;
          return refuse("conflict", "this expense was already deleted");
        }
        if (latest.version !== op.expectedVersion)
          return refuse("conflict", "someone else changed this expense");
        const record = strip(latest);
        this.append(
          this.expenses,
          "expense",
          { ...record, version: latest.version + 1, deleted: true },
          me,
          op.opId,
        );
        return ok;
      }
      case "payment.save": {
        const p = op.input;
        const versions = this.payments.get(p.paymentId);
        const content = paymentContent(p);
        if (p.expectedVersion === null) {
          if (versions) {
            return samePayment(versions[0]!, content) ? ok : refuse("conflict", "id reused");
          }
          if (p.basedOnSeq !== null) {
            const expected = new Set(p.expectedChanges.map((c) => `${c.id}:${c.version}`));
            const since = this.events.filter((e) => e.seq > p.basedOnSeq!);
            if (since.some((e) => !expected.has(`${e.id}:${e.version}`))) {
              return refuse("stale", "the balances changed");
            }
          }
          this.append(
            this.payments,
            "payment",
            { ...content, id: p.paymentId, version: 1, deleted: false, createdAt: "" },
            me,
            op.opId,
          );
          return ok;
        }
        if (!versions) return refuse("not_found", "Payment not found.");
        const latest = versions[versions.length - 1]!;
        const landed = versions[p.expectedVersion];
        if (landed && !landed.deleted && landed.author === me && samePayment(landed, content))
          return ok;
        if (latest.version === p.expectedVersion && !latest.deleted && samePayment(latest, content))
          return ok;
        if (latest.deleted) return refuse("conflict", "this payment was deleted");
        if (latest.version !== p.expectedVersion)
          return refuse("conflict", "someone else changed this payment");
        this.append(
          this.payments,
          "payment",
          {
            ...content,
            id: p.paymentId,
            version: latest.version + 1,
            deleted: false,
            createdAt: "",
          },
          me,
          op.opId,
        );
        return ok;
      }
      case "payment.delete": {
        const versions = this.payments.get(op.paymentId);
        if (!versions) return refuse("not_found", "Payment not found.");
        const latest = versions[versions.length - 1]!;
        if (latest.deleted) {
          if (latest.version === op.expectedVersion + 1 && latest.author === me) return ok;
          return refuse("conflict", "this payment was already deleted");
        }
        if (latest.version !== op.expectedVersion)
          return refuse("conflict", "someone else changed this payment");
        const record = strip(latest);
        this.append(
          this.payments,
          "payment",
          { ...record, version: latest.version + 1, deleted: true },
          me,
          op.opId,
        );
        return ok;
      }
    }
  }

  read(userId: string, after: number, limit: number): PullPage {
    const page = this.events.filter((e) => e.seq > after).slice(0, limit);
    const more = this.events.filter((e) => e.seq > after).length > limit;
    const latest = <T>(table: Map<string, Versioned<T>[]>, id: string) => {
      const versions = table.get(id)!;
      const record = strip(versions[versions.length - 1]!);
      return record as unknown as T;
    };
    const ids = (type: "expense" | "payment") => [
      ...new Set(page.filter((e) => e.type === type).map((e) => e.id)),
    ];
    const members: SyncMember[] = this.members.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      isMe: m.userId === userId,
      isGhost: false,
      hasLeft: false,
    }));
    return {
      v: SYNC_PROTOCOL,
      currency: "PKR",
      seq: page.length > 0 ? page[page.length - 1]!.seq : after,
      more,
      members,
      expenses: ids("expense").map((id) => latest<ExpenseRecord>(this.expenses, id)),
      payments: ids("payment").map((id) => latest<PaymentRecord>(this.payments, id)),
    };
  }

  /** The latest version of everything, as the server sees it. */
  latestExpenses(): ExpenseRecord[] {
    return [...this.expenses.values()].map((v) => v[v.length - 1]!);
  }
  latestPayments(): PaymentRecord[] {
    return [...this.payments.values()].map((v) => v[v.length - 1]!);
  }
}

type ExpenseContent = Omit<ExpenseRecord, "id" | "version" | "deleted" | "createdAt">;
type PaymentContent = Omit<PaymentRecord, "id" | "version" | "deleted" | "createdAt">;

function expenseContent(e: ExpenseInput): ExpenseContent {
  const allocation = computeSplit(e.amount, e.split);
  const members = Object.keys(allocation);
  const weights = splitWeights(e.split, members);
  return {
    description: e.description,
    amount: e.amount,
    payerId: e.payerId,
    splitType: e.split.type,
    spentOn: e.spentOn,
    splits: members.map((m, i) => ({
      memberId: m,
      amount: allocation[m]!,
      weight: weights ? weights[i]! : null,
    })),
  };
}

function paymentContent(p: PaymentInput): PaymentContent {
  return {
    fromId: p.fromId,
    toId: p.toId,
    amount: p.amount,
    settledOn: p.settledOn,
    method: p.method,
    note: p.note,
  };
}

function sameExpense(a: ExpenseContent, b: ExpenseContent) {
  return (
    a.description === b.description &&
    a.amount === b.amount &&
    a.payerId === b.payerId &&
    a.splitType === b.splitType &&
    a.spentOn === b.spentOn &&
    JSON.stringify(a.splits) === JSON.stringify(b.splits)
  );
}

function samePayment(a: PaymentContent, b: PaymentContent) {
  return (
    a.fromId === b.fromId &&
    a.toId === b.toId &&
    a.amount === b.amount &&
    a.settledOn === b.settledOn &&
    a.method === b.method &&
    a.note === b.note
  );
}
