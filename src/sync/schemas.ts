import { z } from "zod";
import { CURRENCIES } from "@/domain/currency";
import { PAYMENT_METHODS } from "@/domain/payments";
import { MAX_EXPENSE_PAISA, SPLIT_TYPES } from "@/domain/splits";
import { PUSH_BATCH_SIZE } from "./protocol";

/**
 * The sync protocol's zod schemas (ADR 0012). The server validates every
 * request with them: what a browser sends is never trusted.
 *
 * Not imported by browser code (ADR 0013): zod's start-up costs a slow
 * phone ~200 ms on the group screen. The browser checks the server's
 * responses with the hand-written parsers in ./protocol.ts instead, and a
 * property test (protocol.test.ts) proves they accept exactly what the
 * response schemas below accept.
 */

/* -------------------------------------------------------------------- ops */

const uuid = z.uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const memberMap = <T extends z.ZodType>(value: T) =>
  z.record(uuid, value).refine((r) => Object.keys(r).length > 0 && Object.keys(r).length <= 100);

export const splitSpecSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("equal"), members: z.array(uuid).min(1).max(100).readonly() }),
  z.object({ type: z.literal("shares"), shares: memberMap(z.int().min(1).max(1000)) }),
  z.object({ type: z.literal("percentages"), basisPoints: memberMap(z.int().min(1).max(10_000)) }),
  z.object({
    type: z.literal("exact"),
    amounts: memberMap(z.int().min(0).max(MAX_EXPENSE_PAISA)),
  }),
]);

export const expenseInputSchema = z.object({
  groupId: uuid,
  /** Chosen by the client when the form opens: the idempotency key. */
  expenseId: uuid,
  /** Null for a new expense; the version the editor started from otherwise. */
  expectedVersion: z.int().min(1).nullable(),
  description: z.string().max(300),
  amount: z.int().min(1).max(MAX_EXPENSE_PAISA),
  payerId: uuid,
  spentOn: day,
  split: splitSpecSchema,
});
export type ExpenseInput = z.infer<typeof expenseInputSchema>;

export const paymentInputSchema = z.object({
  groupId: uuid,
  /** Chosen by the client when the form opens: the idempotency key. */
  paymentId: uuid,
  expectedVersion: z.int().min(1).nullable(),
  /**
   * For a new payment started from a settle-up suggestion: the seq of the
   * last ledger event the suggestion was worked out from. The database
   * refuses if the ledger has moved on since (ADR 0010).
   */
  basedOnSeq: z.int().min(0).nullable(),
  /**
   * With basedOnSeq: the changes this device had queued when the suggestion
   * was worked out (it already counted them). Ledger events that are one of
   * these don't make the suggestion stale; anyone else's do (drizzle/0011).
   */
  expectedChanges: z.array(z.object({ id: uuid, version: z.int().min(1) })).max(200),
  fromId: uuid,
  toId: uuid,
  amount: z.int().min(1).max(MAX_EXPENSE_PAISA),
  settledOn: day,
  method: z.enum(PAYMENT_METHODS).nullable(),
  note: z.string().max(300).nullable(),
});
export type PaymentInput = z.infer<typeof paymentInputSchema>;

/** A queued change. `opId` only matches a result to its op; the record ids are the idempotency keys. */
export const opSchema = z.discriminatedUnion("kind", [
  z.object({ opId: uuid, kind: z.literal("expense.save"), input: expenseInputSchema }),
  z.object({
    opId: uuid,
    kind: z.literal("expense.delete"),
    expenseId: uuid,
    expectedVersion: z.int().min(1),
  }),
  z.object({ opId: uuid, kind: z.literal("payment.save"), input: paymentInputSchema }),
  z.object({
    opId: uuid,
    kind: z.literal("payment.delete"),
    paymentId: uuid,
    expectedVersion: z.int().min(1),
  }),
]);
export type Op = z.infer<typeof opSchema>;

export const pushBodySchema = z.object({
  ops: z.array(opSchema).min(1).max(PUSH_BATCH_SIZE),
});

/* -------------------------------------------------- responses (the oracle) */
const memberSchema = z.object({
  id: uuid,
  displayName: z.string(),
  isMe: z.boolean(),
  isGhost: z.boolean(),
  hasLeft: z.boolean(),
});

const expenseRecordSchema = z.object({
  id: uuid,
  version: z.int().min(1),
  description: z.string(),
  amount: z.int(),
  payerId: uuid,
  splitType: z.enum(SPLIT_TYPES),
  spentOn: day,
  deleted: z.boolean(),
  splits: z.array(z.object({ memberId: uuid, amount: z.int(), weight: z.int().nullable() })),
  createdAt: z.string(),
});

const paymentRecordSchema = z.object({
  id: uuid,
  version: z.int().min(1),
  fromId: uuid,
  toId: uuid,
  amount: z.int(),
  settledOn: day,
  method: z.enum(PAYMENT_METHODS).nullable(),
  note: z.string().nullable(),
  deleted: z.boolean(),
  createdAt: z.string(),
});

export const pullPageSchema = z.object({
  v: z.int(),
  currency: z.enum(CURRENCIES),
  seq: z.int().min(0),
  more: z.boolean(),
  members: z.array(memberSchema),
  expenses: z.array(expenseRecordSchema),
  payments: z.array(paymentRecordSchema),
});

export const pushResponseSchema = z.object({
  v: z.int(),
  results: z.array(
    z.discriminatedUnion("status", [
      z.object({ opId: uuid, status: z.literal("ok") }),
      z.object({
        opId: uuid,
        status: z.literal("rejected"),
        kind: z.enum(["conflict", "stale", "invalid", "forbidden", "not_found"]),
        error: z.string(),
      }),
    ]),
  ),
  stopped: z.literal("rate_limited").optional(),
});
