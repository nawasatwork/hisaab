"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AppError, toAppError } from "@/db/errors";
import { withUser } from "@/db/with-user";
import { computeSplit, MAX_EXPENSE_PAISA, SplitError, type SplitSpec } from "@/domain/splits";
import { enforceRateLimit } from "./groups";
import { getSessionUser } from "./session";

/**
 * Expense writes (ADR 0009). The browser sends the split as typed (a
 * SplitSpec); the server recomputes the paisa with the same pure maths, and
 * the database checks the result again (exact sum, 1-paisa fairness bound,
 * membership). The client never gets to submit paisa amounts it computed for
 * a computed split type.
 */

export type ExpenseResult = { ok: true; expenseId: string } | { ok: false; error: string };

/** Generous for a person, low enough to stop a runaway script. */
const WRITES_PER_HOUR = 300;

const uuid = z.uuid();
const memberMap = <T extends z.ZodType>(value: T) =>
  z.record(uuid, value).refine((r) => Object.keys(r).length > 0 && Object.keys(r).length <= 100);

const splitSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("equal"), members: z.array(uuid).min(1).max(100).readonly() }),
  z.object({ type: z.literal("shares"), shares: memberMap(z.int().min(1).max(1000)) }),
  z.object({ type: z.literal("percentages"), basisPoints: memberMap(z.int().min(1).max(10_000)) }),
  z.object({
    type: z.literal("exact"),
    amounts: memberMap(z.int().min(0).max(MAX_EXPENSE_PAISA)),
  }),
]);

const expenseSchema = z.object({
  groupId: uuid,
  /** Chosen by the client when the form opens: the idempotency key. */
  expenseId: uuid,
  /** Null for a new expense; the version the editor started from otherwise. */
  expectedVersion: z.int().min(1).nullable(),
  description: z.string().max(300),
  amount: z.int().min(1).max(MAX_EXPENSE_PAISA),
  payerId: uuid,
  spentOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  split: splitSchema,
});

export type ExpenseInput = z.infer<typeof expenseSchema>;

/** A Postgres array literal. Only for values already validated as uuids or integers. */
const pgArray = (values: readonly (string | number)[]) => `{${values.join(",")}}`;

function weightsFor(spec: SplitSpec, members: string[]): number[] | null {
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

async function guarded<T>(
  fn: (userId: string) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  try {
    await enforceRateLimit(`expense:write:${user.id}`, 3600, WRITES_PER_HOUR);
    return { ok: true, value: await fn(user.id) };
  } catch (error) {
    if (error instanceof SplitError) return { ok: false, error: error.message };
    const known = toAppError(error);
    if (known) return { ok: false, error: known.message };
    throw error;
  }
}

export async function saveExpense(input: ExpenseInput): Promise<ExpenseResult> {
  const parsed = expenseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Some details are missing or invalid." };
  const e = parsed.data;

  const result = await guarded(async (userId) => {
    const allocation = computeSplit(e.amount, e.split);
    const members = Object.keys(allocation); // ascending member id
    const amounts = members.map((m) => allocation[m]!);
    const weights = weightsFor(e.split, members);
    const content = sql`${e.description}, ${e.amount}, ${e.payerId}, ${e.split.type},
      ${e.spentOn}::date, ${pgArray(members)}::uuid[], ${pgArray(amounts)}::bigint[],
      ${weights ? pgArray(weights) : null}::int[]`;

    return withUser(userId, async (tx) => {
      if (e.expectedVersion === null) {
        await tx.execute(sql`select app.add_expense(${e.expenseId}, ${e.groupId}, ${content})`);
      } else {
        const { rows } = await tx.execute<{ group_id: string }>(
          sql`select group_id from expenses where id = ${e.expenseId}`,
        );
        if (rows[0]?.group_id !== e.groupId) throw new AppError("not_found", "Expense not found.");
        await tx.execute(
          sql`select app.revise_expense(${e.expenseId}, ${e.expectedVersion}, ${content})`,
        );
      }
      return e.expenseId;
    });
  });
  if (!result.ok) return result;
  revalidatePath(`/groups/${e.groupId}`);
  return { ok: true, expenseId: result.value };
}

export async function deleteExpense(
  groupId: string,
  expenseId: string,
  expectedVersion: number,
): Promise<ExpenseResult> {
  const ids = z.object({ groupId: uuid, expenseId: uuid, expectedVersion: z.int().min(1) });
  const parsed = ids.safeParse({ groupId, expenseId, expectedVersion });
  if (!parsed.success) return { ok: false, error: "Expense not found." };

  const result = await guarded((userId) =>
    withUser(userId, async (tx) => {
      const { rows } = await tx.execute<{ group_id: string }>(
        sql`select group_id from expenses where id = ${expenseId}`,
      );
      if (rows[0]?.group_id !== groupId) throw new AppError("not_found", "Expense not found.");
      await tx.execute(sql`select app.delete_expense(${expenseId}, ${expectedVersion})`);
      return expenseId;
    }),
  );
  if (!result.ok) return result;
  revalidatePath(`/groups/${groupId}`);
  return { ok: true, expenseId };
}
