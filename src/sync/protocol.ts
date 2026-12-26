import { CURRENCIES, type Currency } from "@/domain/currency";
import { PAYMENT_METHODS, type PaymentMethod } from "@/domain/payments";
import { SPLIT_TYPES, type SplitType } from "@/domain/splits";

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

// The op types come from the zod schemas the server validates with
// (./schemas.ts). Type-only: no zod reaches the browser (ADR 0013).
export type { ExpenseInput, Op, PaymentInput } from "./schemas";
import type { Op } from "./schemas";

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

/*
 * Never trust the wire, but check it cheaply: these are plain functions, as
 * strict as the zod response schemas in ./schemas.ts (a property test holds
 * them to it), without zod's start-up cost on a slow phone. Like zod, they
 * return fresh objects without unknown keys.
 */

const UUID =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

class Invalid extends Error {}
const fail = (): never => {
  throw new Invalid();
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : fail();
/** Each item read with `read`. An index loop, not map: map skips holes in sparse arrays. */
function list<T>(v: unknown, read: (item: unknown) => T): T[] {
  const items = Array.isArray(v) ? v : fail();
  const out: T[] = [];
  for (let i = 0; i < items.length; i++) out.push(read(items[i]));
  return out;
}
const str = (v: unknown): string => (typeof v === "string" ? v : fail());
const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : fail());
const int = (v: unknown, min = Number.MIN_SAFE_INTEGER): number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min ? v : fail();
const uuid = (v: unknown): string => (UUID.test(str(v)) ? (v as string) : fail());
const day = (v: unknown): string => (DAY.test(str(v)) ? (v as string) : fail());
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T =>
  options.includes(v as T) ? (v as T) : fail();
const nullable = <T>(v: unknown, read: (v: unknown) => T): T | null =>
  v === null ? null : read(v);

function member(v: unknown): SyncMember {
  const o = obj(v);
  return {
    id: uuid(o.id),
    displayName: str(o.displayName),
    isMe: bool(o.isMe),
    isGhost: bool(o.isGhost),
    hasLeft: bool(o.hasLeft),
  };
}

function expense(v: unknown): ExpenseRecord {
  const o = obj(v);
  return {
    id: uuid(o.id),
    version: int(o.version, 1),
    description: str(o.description),
    amount: int(o.amount),
    payerId: uuid(o.payerId),
    splitType: oneOf(o.splitType, SPLIT_TYPES),
    spentOn: day(o.spentOn),
    deleted: bool(o.deleted),
    splits: list(o.splits, (line) => {
      const l = obj(line);
      return { memberId: uuid(l.memberId), amount: int(l.amount), weight: nullable(l.weight, int) };
    }),
    createdAt: str(o.createdAt),
  };
}

function payment(v: unknown): PaymentRecord {
  const o = obj(v);
  return {
    id: uuid(o.id),
    version: int(o.version, 1),
    fromId: uuid(o.fromId),
    toId: uuid(o.toId),
    amount: int(o.amount),
    settledOn: day(o.settledOn),
    method: nullable(o.method, (m) => oneOf(m, PAYMENT_METHODS)),
    note: nullable(o.note, str),
    deleted: bool(o.deleted),
    createdAt: str(o.createdAt),
  };
}

const REJECT_KINDS: readonly RejectKind[] = [
  "conflict",
  "stale",
  "invalid",
  "forbidden",
  "not_found",
];

function result(v: unknown): OpResult {
  const o = obj(v);
  if (o.status === "ok") return { opId: uuid(o.opId), status: "ok" };
  if (o.status === "rejected") {
    return {
      opId: uuid(o.opId),
      status: "rejected",
      kind: oneOf(o.kind, REJECT_KINDS),
      error: str(o.error),
    };
  }
  return fail();
}

function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}

/** A pull page from the network, or null if it isn't one (never trust the wire). */
export function parsePullPage(value: unknown): PullPage | null {
  return attempt(() => {
    const o = obj(value);
    return {
      v: int(o.v),
      currency: oneOf(o.currency, CURRENCIES),
      seq: int(o.seq, 0),
      more: bool(o.more),
      members: list(o.members, member),
      expenses: list(o.expenses, expense),
      payments: list(o.payments, payment),
    };
  });
}

export function parsePushResponse(value: unknown): PushResponse | null {
  return attempt(() => {
    const o = obj(value);
    const response: PushResponse = { v: int(o.v), results: list(o.results, result) };
    if (o.stopped !== undefined) response.stopped = oneOf(o.stopped, ["rate_limited"] as const);
    return response;
  });
}
