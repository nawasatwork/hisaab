import "server-only";
import { sql } from "drizzle-orm";
import type { PaymentMethod } from "@/domain/payments";
import type { Currency } from "@/domain/currency";
import type { SplitType } from "@/domain/splits";
import { withUser, type Tx } from "@/db/with-user";
import { isUuid } from "./groups";

/**
 * Reads for the ledger screens (ADR 0009). Like every read, they run through
 * withUser so RLS decides which rows exist. Balances come from
 * app.group_balances: derived from the latest versions on every read.
 */

export type LedgerMember = {
  id: string;
  displayName: string;
  isMe: boolean;
  isGhost: boolean;
  /** Left or was removed. Still shown while they owe or are owed. */
  hasLeft: boolean;
};

export type Balance = LedgerMember & { paid: number; owed: number; balance: number };

export type ExpenseSummary = {
  id: string;
  version: number;
  description: string;
  amount: number;
  payerId: string;
  spentOn: string;
  /** What the viewer owes for this expense (0 if not in the split). */
  myShare: number;
  edited: boolean;
};

export type PaymentSummary = {
  id: string;
  version: number;
  fromId: string;
  toId: string;
  amount: number;
  settledOn: string;
  method: PaymentMethod | null;
  note: string | null;
  edited: boolean;
};

export type Ledger = {
  currency: Currency;
  /**
   * The seq of the last ledger event when this was read (0 for none). A
   * payment recorded from a settle-up suggestion sends it back, and the
   * database refuses if the ledger has moved on since (ADR 0010).
   */
  seq: number;
  members: LedgerMember[];
  balances: Balance[];
  expenses: ExpenseSummary[];
  payments: PaymentSummary[];
};

export type PaymentVersion = {
  version: number;
  fromId: string;
  toId: string;
  amount: number;
  settledOn: string;
  method: PaymentMethod | null;
  note: string | null;
  deleted: boolean;
  authorId: string;
  createdAt: Date;
};

export type PaymentDetail = {
  id: string;
  currency: Currency;
  members: LedgerMember[];
  /** Newest first. history[0] is the current state. */
  history: PaymentVersion[];
};

export type SplitLine = { memberId: string; amount: number; weight: number | null };

export type ExpenseVersion = {
  version: number;
  description: string;
  amount: number;
  payerId: string;
  splitType: SplitType;
  spentOn: string;
  deleted: boolean;
  authorId: string;
  createdAt: Date;
  splits: SplitLine[];
};

export type ExpenseDetail = {
  id: string;
  currency: Currency;
  members: LedgerMember[];
  /** Newest first. history[0] is the current state. */
  history: ExpenseVersion[];
};

/** How many recent expenses the group screen lists (paging comes with M6). */
const EXPENSE_LIMIT = 200;

async function loadMembers(tx: Tx, userId: string, groupId: string): Promise<LedgerMember[]> {
  const { rows } = await tx.execute<{
    id: string;
    display_name: string;
    user_id: string | null;
    left_at: Date | null;
  }>(sql`
    select id, display_name, user_id, left_at from group_members
    where group_id = ${groupId}
    order by (left_at is not null), lower(display_name)`);
  return rows.map((m) => ({
    id: m.id,
    displayName: m.display_name,
    isMe: m.user_id === userId && m.left_at === null,
    isGhost: m.user_id === null,
    hasLeft: m.left_at !== null,
  }));
}

export async function getLedger(userId: string, groupId: string): Promise<Ledger | null> {
  if (!isUuid(groupId)) return null;
  return withUser(userId, async (tx) => {
    const group = await tx.execute<{ currency: Currency }>(
      sql`select currency from groups where id = ${groupId}`,
    );
    const currency = group.rows[0]?.currency;
    if (!currency) return null;

    // Read before the balances: each statement sees its own snapshot, and a
    // write landing in between must leave seq older than the balances (a
    // needless refresh), never newer (a missed change).
    const seqRow = await tx.execute<{ seq: string }>(
      sql`select coalesce(max(seq), 0) as seq from ledger_events where group_id = ${groupId}`,
    );

    const members = await loadMembers(tx, userId, groupId);
    const me = members.find((m) => m.isMe);

    const balanceRows = await tx.execute<{
      member_id: string;
      paid: string;
      owed: string;
      balance: string;
    }>(sql`select member_id, paid, owed, balance from app.group_balances(${groupId})`);
    const byId = new Map(members.map((m) => [m.id, m]));
    const balances = balanceRows.rows
      .map((r) => ({
        ...byId.get(r.member_id)!,
        paid: Number(r.paid),
        owed: Number(r.owed),
        balance: Number(r.balance),
      }))
      // Someone who left with nothing outstanding is just history.
      .filter((b) => !b.hasLeft || b.balance !== 0)
      .sort((a, b) => b.balance - a.balance || a.displayName.localeCompare(b.displayName));

    const expenseRows = await tx.execute<{
      expense_id: string;
      version: number;
      description: string;
      amount: string;
      payer_member_id: string;
      spent_on: string;
      my_share: string | null;
    }>(sql`
      select l.expense_id, l.version, l.description, l.amount, l.payer_member_id,
             to_char(l.spent_on, 'YYYY-MM-DD') as spent_on, s.amount as my_share
      from (
        select distinct on (v.expense_id) v.*
        from expense_versions v
        where v.group_id = ${groupId}
        order by v.expense_id, v.version desc
      ) l
      left join expense_splits s
        on s.expense_id = l.expense_id and s.version = l.version and s.member_id = ${me?.id ?? null}
      where not l.deleted
      order by l.spent_on desc, l.created_at desc
      limit ${EXPENSE_LIMIT}`);

    return {
      currency,
      seq: Number(seqRow.rows[0]?.seq ?? 0),
      members,
      balances,
      expenses: expenseRows.rows.map((r) => ({
        id: r.expense_id,
        version: r.version,
        description: r.description,
        amount: Number(r.amount),
        payerId: r.payer_member_id,
        spentOn: r.spent_on,
        myShare: Number(r.my_share ?? 0),
        edited: r.version > 1,
      })),
      payments: await loadPayments(tx, groupId),
    };
  });
}

type PaymentRow = {
  settlement_id: string;
  version: number;
  from_member_id: string;
  to_member_id: string;
  amount: string;
  settled_on: string;
  method: PaymentMethod | null;
  note: string | null;
  deleted: boolean;
  author_member_id: string;
  created_at: Date;
};

async function loadPayments(tx: Tx, groupId: string): Promise<PaymentSummary[]> {
  const { rows } = await tx.execute<PaymentRow>(sql`
    select l.settlement_id, l.version, l.from_member_id, l.to_member_id, l.amount,
           to_char(l.settled_on, 'YYYY-MM-DD') as settled_on, l.method, l.note
    from (
      select distinct on (v.settlement_id) v.*
      from settlement_versions v
      where v.group_id = ${groupId}
      order by v.settlement_id, v.version desc
    ) l
    where not l.deleted
    order by l.settled_on desc, l.created_at desc
    limit ${EXPENSE_LIMIT}`);
  return rows.map((r) => ({
    id: r.settlement_id,
    version: r.version,
    fromId: r.from_member_id,
    toId: r.to_member_id,
    amount: Number(r.amount),
    settledOn: r.settled_on,
    method: r.method,
    note: r.note,
    edited: r.version > 1,
  }));
}

export async function getPayment(
  userId: string,
  groupId: string,
  paymentId: string,
): Promise<PaymentDetail | null> {
  if (!isUuid(groupId) || !isUuid(paymentId)) return null;
  return withUser(userId, async (tx) => {
    const group = await tx.execute<{ currency: Currency }>(
      sql`select currency from groups where id = ${groupId}`,
    );
    const currency = group.rows[0]?.currency;
    if (!currency) return null;
    const { rows } = await tx.execute<PaymentRow>(sql`
      select settlement_id, version, from_member_id, to_member_id, amount,
             to_char(settled_on, 'YYYY-MM-DD') as settled_on, method, note, deleted,
             author_member_id, created_at
      from settlement_versions
      where settlement_id = ${paymentId} and group_id = ${groupId}
      order by version desc`);
    if (rows.length === 0) return null;
    return {
      id: paymentId,
      currency,
      members: await loadMembers(tx, userId, groupId),
      history: rows.map((r) => ({
        version: r.version,
        fromId: r.from_member_id,
        toId: r.to_member_id,
        amount: Number(r.amount),
        settledOn: r.settled_on,
        method: r.method,
        note: r.note,
        deleted: r.deleted,
        authorId: r.author_member_id,
        createdAt: new Date(r.created_at),
      })),
    };
  });
}

export async function getExpense(
  userId: string,
  groupId: string,
  expenseId: string,
): Promise<ExpenseDetail | null> {
  if (!isUuid(groupId) || !isUuid(expenseId)) return null;
  return withUser(userId, async (tx) => {
    const group = await tx.execute<{ currency: Currency }>(
      sql`select currency from groups where id = ${groupId}`,
    );
    const currency = group.rows[0]?.currency;
    if (!currency) return null;

    const versions = await tx.execute<{
      version: number;
      description: string;
      amount: string;
      payer_member_id: string;
      split_type: SplitType;
      spent_on: string;
      deleted: boolean;
      author_member_id: string;
      created_at: Date;
    }>(sql`
      select version, description, amount, payer_member_id, split_type,
             to_char(spent_on, 'YYYY-MM-DD') as spent_on, deleted, author_member_id, created_at
      from expense_versions
      where expense_id = ${expenseId} and group_id = ${groupId}
      order by version desc`);
    if (versions.rows.length === 0) return null;

    const splits = await tx.execute<{
      version: number;
      member_id: string;
      amount: string;
      weight: number | null;
    }>(sql`
      select version, member_id, amount, weight from expense_splits
      where expense_id = ${expenseId} and group_id = ${groupId}`);

    const members = await loadMembers(tx, userId, groupId);
    const nameOrder = new Map(members.map((m, i) => [m.id, i]));

    return {
      id: expenseId,
      currency,
      members,
      history: versions.rows.map((v) => ({
        version: v.version,
        description: v.description,
        amount: Number(v.amount),
        payerId: v.payer_member_id,
        splitType: v.split_type,
        spentOn: v.spent_on,
        deleted: v.deleted,
        authorId: v.author_member_id,
        createdAt: new Date(v.created_at),
        splits: splits.rows
          .filter((s) => s.version === v.version)
          .map((s) => ({ memberId: s.member_id, amount: Number(s.amount), weight: s.weight }))
          .sort((a, b) => (nameOrder.get(a.memberId) ?? 0) - (nameOrder.get(b.memberId) ?? 0)),
      })),
    };
  });
}
