"use server";

import { sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { AppError } from "@/db/errors";
import { PAYMENT_METHODS } from "@/domain/payments";
import { withUser } from "@/db/with-user";
import { MAX_EXPENSE_PAISA } from "@/domain/splits";
import { guarded } from "./ledger-guard";

/**
 * Payment writes (ADR 0010). Any active member may record a payment between
 * any two members (ghosts can't record for themselves), and it counts at
 * once. The database checks membership, the amount and the history rules.
 */

export type PaymentResult =
  | { ok: true; paymentId: string }
  /** stale: recorded from a suggestion, but the balances have changed since. */
  | { ok: false; error: string; stale?: true };

const uuid = z.uuid();

const paymentSchema = z.object({
  groupId: uuid,
  /** Chosen by the client when the form opens: the idempotency key. */
  paymentId: uuid,
  expectedVersion: z.int().min(1).nullable(),
  /**
   * For a new payment started from a settle-up suggestion: the seq of the
   * last ledger event the suggestion was worked out from. The database
   * refuses if the ledger has moved on since.
   */
  basedOnSeq: z.int().min(0).nullable(),
  fromId: uuid,
  toId: uuid,
  amount: z.int().min(1).max(MAX_EXPENSE_PAISA),
  settledOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(PAYMENT_METHODS).nullable(),
  note: z.string().max(300).nullable(),
});

export type PaymentInput = z.infer<typeof paymentSchema>;

async function requireInGroup(
  tx: Parameters<Parameters<typeof withUser>[1]>[0],
  paymentId: string,
  groupId: string,
) {
  const { rows } = await tx.execute<{ group_id: string }>(
    sql`select group_id from settlements where id = ${paymentId}`,
  );
  if (rows[0]?.group_id !== groupId) throw new AppError("not_found", "Payment not found.");
}

export async function savePayment(input: PaymentInput): Promise<PaymentResult> {
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Some details are missing or invalid." };
  const p = parsed.data;
  if (p.fromId === p.toId) return { ok: false, error: "Choose two different people." };

  const result = await guarded(p.groupId, (userId) =>
    withUser(userId, async (tx) => {
      const content = sql`${p.fromId}, ${p.toId}, ${p.amount}, ${p.settledOn}::date,
        ${p.method}, ${p.note}`;
      if (p.expectedVersion === null) {
        await tx.execute(
          sql`select app.record_payment(${p.paymentId}, ${p.groupId}, ${content}, ${p.basedOnSeq})`,
        );
      } else {
        await requireInGroup(tx, p.paymentId, p.groupId);
        await tx.execute(
          sql`select app.revise_payment(${p.paymentId}, ${p.expectedVersion}, ${content})`,
        );
      }
      return p.paymentId;
    }),
  );
  if (!result.ok) {
    if (result.kind === "stale") {
      return { ok: false, error: "The balances just changed.", stale: true };
    }
    return { ok: false, error: result.error };
  }
  revalidatePath(`/groups/${p.groupId}`);
  return { ok: true, paymentId: result.value };
}

export async function deletePayment(
  groupId: string,
  paymentId: string,
  expectedVersion: number,
): Promise<PaymentResult> {
  const ids = z.object({ groupId: uuid, paymentId: uuid, expectedVersion: z.int().min(1) });
  if (!ids.safeParse({ groupId, paymentId, expectedVersion }).success) {
    return { ok: false, error: "Payment not found." };
  }
  const result = await guarded(groupId, (userId) =>
    withUser(userId, async (tx) => {
      await requireInGroup(tx, paymentId, groupId);
      await tx.execute(sql`select app.delete_payment(${paymentId}, ${expectedVersion})`);
      return paymentId;
    }),
  );
  if (!result.ok) return result;
  revalidatePath(`/groups/${groupId}`);
  return { ok: true, paymentId };
}
