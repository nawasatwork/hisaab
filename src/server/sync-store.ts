import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Currency } from "@/domain/currency";
import type { PaymentMethod } from "@/domain/payments";
import { computeSplit, SplitError, splitWeights, type SplitType } from "@/domain/splits";
import { AppError, toAppError } from "@/db/errors";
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
} from "@/sync/protocol";

/**
 * The database half of sync (ADR 0012): read a page of changes, apply one
 * queued change. Both take a transaction already running as the user
 * (withUser), so RLS and the checked app.* functions decide what's allowed,
 * exactly as for every other read and write.
 *
 * Deliberately free of "server-only" and of the app's pool, so the
 * integration tests run these same functions against a real Postgres.
 */

/** The part of a Drizzle transaction this module needs. */
export type Exec = Pick<NodePgDatabase, "execute">;

/* ------------------------------------------------------------------ reads */

export async function loadMembers(
  tx: Exec,
  userId: string,
  groupId: string,
): Promise<SyncMember[]> {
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

const pgUuids = (ids: string[]) => `{${ids.join(",")}}`;

/**
 * The group's changes after `after`, at most `limit` events. Null if the
 * group doesn't exist or the user isn't in it (RLS makes those the same).
 *
 * Gapless per-group seqs (ADR 0005) are what make "after N" safe: a seq
 * becomes visible only after every smaller one in the group has.
 */
export async function readChanges(
  tx: Exec,
  userId: string,
  groupId: string,
  after: number,
  limit: number,
): Promise<PullPage | null> {
  const group = await tx.execute<{ currency: Currency }>(
    sql`select currency from groups where id = ${groupId}`,
  );
  const currency = group.rows[0]?.currency;
  if (!currency) return null;

  const events = await tx.execute<{
    seq: string;
    expense_id: string | null;
    settlement_id: string | null;
  }>(sql`
    select seq, expense_id, settlement_id from ledger_events
    where group_id = ${groupId} and seq > ${after}
    order by seq
    limit ${limit + 1}`);
  const more = events.rows.length > limit;
  const page = events.rows.slice(0, limit);
  const seq = page.length > 0 ? Number(page[page.length - 1]!.seq) : after;

  const expenseIds = [...new Set(page.flatMap((e) => (e.expense_id ? [e.expense_id] : [])))];
  const paymentIds = [...new Set(page.flatMap((e) => (e.settlement_id ? [e.settlement_id] : [])))];

  return {
    v: SYNC_PROTOCOL,
    currency,
    seq,
    more,
    members: await loadMembers(tx, userId, groupId),
    expenses: expenseIds.length > 0 ? await latestExpenses(tx, groupId, expenseIds) : [],
    payments: paymentIds.length > 0 ? await latestPayments(tx, groupId, paymentIds) : [],
  };
}

async function latestExpenses(tx: Exec, groupId: string, ids: string[]): Promise<ExpenseRecord[]> {
  const { rows } = await tx.execute<{
    expense_id: string;
    version: number;
    description: string;
    amount: string;
    payer_member_id: string;
    split_type: SplitType;
    spent_on: string;
    deleted: boolean;
    created_at: Date;
    splits: { m: string; a: string | number; w: number | null }[];
  }>(sql`
    with latest as (
      select distinct on (v.expense_id) v.*
      from expense_versions v
      where v.group_id = ${groupId} and v.expense_id = any(${pgUuids(ids)}::uuid[])
      order by v.expense_id, v.version desc
    )
    select l.expense_id, l.version, l.description, l.amount, l.payer_member_id, l.split_type,
           to_char(l.spent_on, 'YYYY-MM-DD') as spent_on, l.deleted, l.created_at,
           coalesce(
             (select json_agg(json_build_object('m', s.member_id, 'a', s.amount, 'w', s.weight)
                              order by s.member_id)
              from expense_splits s
              where s.expense_id = l.expense_id and s.version = l.version),
             '[]'::json) as splits
    from latest l`);
  return rows.map((r) => ({
    id: r.expense_id,
    version: r.version,
    description: r.description,
    amount: Number(r.amount),
    payerId: r.payer_member_id,
    splitType: r.split_type,
    spentOn: r.spent_on,
    deleted: r.deleted,
    splits: r.splits.map((s) => ({ memberId: s.m, amount: Number(s.a), weight: s.w })),
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

async function latestPayments(tx: Exec, groupId: string, ids: string[]): Promise<PaymentRecord[]> {
  const { rows } = await tx.execute<{
    settlement_id: string;
    version: number;
    from_member_id: string;
    to_member_id: string;
    amount: string;
    settled_on: string;
    method: PaymentMethod | null;
    note: string | null;
    deleted: boolean;
    created_at: Date;
  }>(sql`
    select distinct on (v.settlement_id) v.settlement_id, v.version, v.from_member_id,
           v.to_member_id, v.amount, to_char(v.settled_on, 'YYYY-MM-DD') as settled_on,
           v.method, v.note, v.deleted, v.created_at
    from settlement_versions v
    where v.group_id = ${groupId} and v.settlement_id = any(${pgUuids(ids)}::uuid[])
    order by v.settlement_id, v.version desc`);
  return rows.map((r) => ({
    id: r.settlement_id,
    version: r.version,
    fromId: r.from_member_id,
    toId: r.to_member_id,
    amount: Number(r.amount),
    settledOn: r.settled_on,
    method: r.method,
    note: r.note,
    deleted: r.deleted,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/* ----------------------------------------------------------------- writes */

/** A Postgres array literal. Only for values already validated as uuids or integers. */
const pgArray = (values: readonly (string | number)[]) => `{${values.join(",")}}`;

/**
 * Add or revise an expense. The server recomputes the paisa from the split
 * as typed, with the same pure maths the form previewed, and the database
 * checks the result again (exact sum, fairness bound, membership).
 */
export async function writeExpense(tx: Exec, e: ExpenseInput): Promise<void> {
  const allocation = computeSplit(e.amount, e.split);
  const members = Object.keys(allocation); // ascending member id
  const amounts = members.map((m) => allocation[m]!);
  const weights = splitWeights(e.split, members);
  const content = sql`${e.description}, ${e.amount}, ${e.payerId}, ${e.split.type},
    ${e.spentOn}::date, ${pgArray(members)}::uuid[], ${pgArray(amounts)}::bigint[],
    ${weights ? pgArray(weights) : null}::int[]`;
  if (e.expectedVersion === null) {
    await tx.execute(sql`select app.add_expense(${e.expenseId}, ${e.groupId}, ${content})`);
  } else {
    await requireIn(tx, "expenses", e.expenseId, e.groupId);
    await tx.execute(
      sql`select app.revise_expense(${e.expenseId}, ${e.expectedVersion}, ${content})`,
    );
  }
}

export async function removeExpense(
  tx: Exec,
  groupId: string,
  expenseId: string,
  expectedVersion: number,
): Promise<void> {
  await requireIn(tx, "expenses", expenseId, groupId);
  await tx.execute(sql`select app.delete_expense(${expenseId}, ${expectedVersion})`);
}

/** Record or revise a payment. */
export async function writePayment(tx: Exec, p: PaymentInput): Promise<void> {
  if (p.fromId === p.toId) throw new AppError("invalid", "Choose two different people.");
  const content = sql`${p.fromId}, ${p.toId}, ${p.amount}, ${p.settledOn}::date,
    ${p.method}, ${p.note}`;
  if (p.expectedVersion === null) {
    await tx.execute(
      sql`select app.record_payment(${p.paymentId}, ${p.groupId}, ${content}, ${p.basedOnSeq},
        ${pgArray(p.expectedChanges.map((c) => c.id))}::uuid[],
        ${pgArray(p.expectedChanges.map((c) => c.version))}::int[])`,
    );
  } else {
    await requireIn(tx, "settlements", p.paymentId, p.groupId);
    await tx.execute(
      sql`select app.revise_payment(${p.paymentId}, ${p.expectedVersion}, ${content})`,
    );
  }
}

export async function removePayment(
  tx: Exec,
  groupId: string,
  paymentId: string,
  expectedVersion: number,
): Promise<void> {
  await requireIn(tx, "settlements", paymentId, groupId);
  await tx.execute(sql`select app.delete_payment(${paymentId}, ${expectedVersion})`);
}

/** The record exists and belongs to this group (RLS already hides other groups). */
async function requireIn(
  tx: Exec,
  table: "expenses" | "settlements",
  id: string,
  groupId: string,
): Promise<void> {
  const { rows } = await tx.execute<{ group_id: string }>(
    sql`select group_id from ${sql.identifier(table)} where id = ${id}`,
  );
  if (rows[0]?.group_id !== groupId) {
    throw new AppError(
      "not_found",
      table === "expenses" ? "Expense not found." : "Payment not found.",
    );
  }
}

/** Apply one queued change. Throws for anything that isn't an intentional refusal. */
export async function applyOp(tx: Exec, groupId: string, op: Op): Promise<void> {
  switch (op.kind) {
    case "expense.save":
      if (op.input.groupId !== groupId) throw new AppError("invalid", "Wrong group.");
      return writeExpense(tx, op.input);
    case "expense.delete":
      return removeExpense(tx, groupId, op.expenseId, op.expectedVersion);
    case "payment.save":
      if (op.input.groupId !== groupId) throw new AppError("invalid", "Wrong group.");
      return writePayment(tx, op.input);
    case "payment.delete":
      return removePayment(tx, groupId, op.paymentId, op.expectedVersion);
  }
}

/**
 * An intentional refusal as an op result, or undefined for a real failure
 * (an outage or a bug), which the caller lets surface. Rate limiting isn't a
 * refusal: it passes, so the caller stops the batch instead.
 */
export function refusal(opId: string, error: unknown): OpResult | undefined {
  if (error instanceof SplitError) {
    return { opId, status: "rejected", kind: "invalid", error: error.message };
  }
  const known = toAppError(error);
  if (!known || known.kind === "rate_limited") return undefined;
  const kind =
    known.kind === "conflict" || known.kind === "stale" || known.kind === "not_found"
      ? known.kind
      : known.kind === "invalid"
        ? "invalid"
        : "forbidden";
  return { opId, status: "rejected", kind, error: known.message };
}
