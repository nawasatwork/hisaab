import type { SubmitOutcome, SyncEngine } from "@/sync/engine";
import type { ExpenseInput, PaymentInput } from "@/sync/protocol";

/**
 * How long a form waits for the server before saying "saved on this phone".
 * Long enough for a slow 3G round trip and a cold start; short enough that
 * nobody stares at a spinner when the signal is gone.
 */
export const SAVE_WAIT_MS = 8_000;

/** What a form calls to save: queue the change, wait up to waitMs for the server. */
export type Submit<T> = (input: T, waitMs: number) => Promise<SubmitOutcome>;

/** A form's submit, through the engine. A refusal comes back to the open form, not the queue. */
export function submitter(engine: SyncEngine | null, groupId: string) {
  const send = (op: Parameters<SyncEngine["submit"]>[1], waitMs: number): Promise<SubmitOutcome> =>
    engine
      ? engine.submit(groupId, op, { waitMs, dropIfRejected: true })
      : Promise.resolve({
          status: "rejected",
          kind: "invalid",
          error: "Still loading. Try again.",
        });
  return {
    expense: ((input, waitMs) =>
      send(
        { opId: crypto.randomUUID(), kind: "expense.save", input },
        waitMs,
      )) satisfies Submit<ExpenseInput>,
    payment: ((input, waitMs) =>
      send(
        { opId: crypto.randomUUID(), kind: "payment.save", input },
        waitMs,
      )) satisfies Submit<PaymentInput>,
    deleteExpense: (expenseId: string, expectedVersion: number, waitMs: number) =>
      send(
        { opId: crypto.randomUUID(), kind: "expense.delete", expenseId, expectedVersion },
        waitMs,
      ),
    deletePayment: (paymentId: string, expectedVersion: number, waitMs: number) =>
      send(
        { opId: crypto.randomUUID(), kind: "payment.delete", paymentId, expectedVersion },
        waitMs,
      ),
  };
}

export type Submitter = ReturnType<typeof submitter>;
