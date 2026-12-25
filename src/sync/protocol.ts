import { z } from "zod";
import { CURRENCIES, type Currency } from "@/domain/currency";
import { PAYMENT_METHODS, type PaymentMethod } from "@/domain/payments";
import { MAX_EXPENSE_PAISA, SPLIT_TYPES, type SplitType } from "@/domain/splits";

/**
 * The offline sync protocol (ADR 0005, ADR 0012): what the browser and the
 * server say to each other. Shared by both sides, so a change here is a
 * change to both.
 *
 *   GET  /api/groups/:id/sync?after=N  → the group's changes after seq N
 *   POST /api/groups/:id/sync          → a batch of queued changes
 *
 * Every request carries `X-Hisaab-Sync: <version>`. A custom header also
 * means a page on another site can't make the browser send these requests
 * with the user's cookie: it would need a CORS preflight we never allow.
 */

/** Bump when a change would confuse older clients; the server answers 426. */
export const SYNC_PROTOCOL = 1;
export const SYNC_HEADER = "x-hisaab-sync";

/** Events per pull page: a long-offline phone catches up in a few requests. */
export const PULL_PAGE_SIZE = 500;
/** Changes per push request. */
export const PUSH_BATCH_SIZE = 50;

/* ---------------------------------------------------------------- records */

export type SyncMember = {
  id: string;
  displayName: string;
  isMe: boolean;
  isGhost: boolean;
  hasLeft: boolean;
};

export type SplitLine = { memberId: string; amount: number; weight: number | null };

/** The latest version of an expense, as the device keeps it. */
export type ExpenseRecord = {
  id: string;
  version: number;
  description: string;
  amount: number;
  payerId: string;
  splitType: SplitType;
  spentOn: string;
  deleted: boolean;
  splits: SplitLine[];
  /** When this version was written (ISO). Orders expenses on the same day. */
  createdAt: string;
};

/** The latest version of a payment, as the device keeps it. */
export type PaymentRecord = {
  id: string;
  version: number;
  fromId: string;
  toId: string;
  amount: number;
  settledOn: string;
  method: PaymentMethod | null;
  note: string | null;
  deleted: boolean;
  createdAt: string;
};

/**
 * One page of changes. `seq` is the last event this page covers: ask for
 * `after=seq` next. Records are the latest versions of everything the page's
 * events touched, which may be newer than `seq`. That's safe, because a
 * device only ever moves a record forward (higher version wins).
 */
export type PullPage = {
  v: number;
  currency: Currency;
  seq: number;
  more: boolean;
  members: SyncMember[];
  expenses: ExpenseRecord[];
  payments: PaymentRecord[];
};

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

/** Why the server refused a change. Each is final: resending won't help. */
export type RejectKind = "conflict" | "stale" | "invalid" | "forbidden" | "not_found";

export type OpResult =
  | { opId: string; status: "ok" }
  | { opId: string; status: "rejected"; kind: RejectKind; error: string };

/**
 * Results in op order. When the server stopped early for a reason that will
 * pass (the hourly write limit), `stopped` says so and the remaining ops have
 * no result: send them again later.
 */
export type PushResponse = { v: number; results: OpResult[]; stopped?: "rate_limited" };

/** Which record an op changes. Ops on one record must reach the server in order. */
export function opSubject(op: Op): { type: "expense" | "payment"; id: string } {
  switch (op.kind) {
    case "expense.save":
      return { type: "expense", id: op.input.expenseId };
    case "expense.delete":
      return { type: "expense", id: op.expenseId };
    case "payment.save":
      return { type: "payment", id: op.input.paymentId };
    case "payment.delete":
      return { type: "payment", id: op.paymentId };
  }
}

/* ---------------------------------------------------- response validation */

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

const pullPageSchema = z.object({
  v: z.int(),
  currency: z.enum(CURRENCIES),
  seq: z.int().min(0),
  more: z.boolean(),
  members: z.array(memberSchema),
  expenses: z.array(expenseRecordSchema),
  payments: z.array(paymentRecordSchema),
});

const pushResponseSchema = z.object({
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

/** A pull page from the network, or null if it isn't one (never trust the wire). */
export function parsePullPage(value: unknown): PullPage | null {
  const parsed = pullPageSchema.safeParse(value);
  return parsed.success ? (parsed.data as PullPage) : null;
}

export function parsePushResponse(value: unknown): PushResponse | null {
  const parsed = pushResponseSchema.safeParse(value);
  return parsed.success ? (parsed.data as PushResponse) : null;
}
