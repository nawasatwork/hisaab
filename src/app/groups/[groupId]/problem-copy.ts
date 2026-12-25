import type { Currency } from "@/domain/currency";
import { formatMoney } from "@/domain/money";
import type { Overlaid, OutboxItem } from "@/sync/state";

/**
 * What the screen says about a change the server refused (ADR 0012: first
 * edit wins, and the person decides). Pure, so the wording is tested.
 */

export type ProblemAction =
  /** Open the editor on the current version, with your values. */
  | "edit-again"
  /** Send the payment again without the suggestion check. */
  | "record-anyway"
  /** Delete the current version. */
  | "delete-anyway"
  | "discard";

export type ProblemCopy = {
  title: string;
  body: string;
  actions: ProblemAction[];
  /** The label for "discard": what giving up means here. */
  discardLabel: string;
};

type Names = (memberId: string) => string;

export function describeProblem(
  item: OutboxItem,
  records: Overlaid,
  name: Names,
  currency: Currency,
): ProblemCopy {
  const op = item.op;
  const error = item.problem?.error ?? "It couldn't be saved.";
  const money = (paisa: number) => formatMoney(paisa, { code: currency });
  const gone = item.problem?.kind === "forbidden";

  switch (op.kind) {
    case "expense.save": {
      const now = records.expenses[op.input.expenseId];
      const what = `“${op.input.description.trim() || "Expense"}”`;
      if (op.input.expectedVersion === null || gone) {
        return {
          title: `${what} wasn't ${op.input.expectedVersion === null ? "added" : "saved"}`,
          body: error,
          actions: ["discard"],
          discardLabel: "Dismiss",
        };
      }
      if (now?.deleted) {
        return {
          title: `Your edit to ${what} wasn't saved`,
          body: "Someone deleted it before your edit reached Hisaab.",
          actions: ["discard"],
          discardLabel: "Dismiss",
        };
      }
      if (item.problem?.kind === "conflict" && now) {
        return {
          title: `Your edit to ${what} wasn't saved`,
          body: "Someone changed it before your edit reached Hisaab. Their version is shown now. You can make your change again on top of it.",
          actions: ["edit-again", "discard"],
          discardLabel: "Keep their version",
        };
      }
      return {
        title: `Your edit to ${what} wasn't saved`,
        body: error,
        actions: ["discard"],
        discardLabel: "Dismiss",
      };
    }

    case "expense.delete": {
      const now = records.expenses[op.expenseId];
      const what = `“${now?.description ?? "An expense"}”`;
      if (item.problem?.kind === "conflict" && now && !now.deleted && !gone) {
        return {
          title: `${what} wasn't deleted`,
          body: "Someone changed it before your delete reached Hisaab.",
          actions: ["delete-anyway", "discard"],
          discardLabel: "Keep it",
        };
      }
      return {
        title: `${what} wasn't deleted`,
        body: error,
        actions: ["discard"],
        discardLabel: "Dismiss",
      };
    }

    case "payment.save": {
      const p = op.input;
      const what = `${name(p.fromId)} paid ${name(p.toId)} ${money(p.amount)}`;
      if (p.expectedVersion === null && item.problem?.kind === "stale" && !gone) {
        return {
          title: "A payment wasn't recorded",
          body: `${what}: the balances changed before it reached Hisaab, so the suggestion it came from was out of date. Check Settle up before recording it again.`,
          actions: ["record-anyway", "discard"],
          discardLabel: "Don't record",
        };
      }
      return {
        title:
          p.expectedVersion === null
            ? "A payment wasn't recorded"
            : "Your edit to a payment wasn't saved",
        body: `${what}. ${error}`,
        actions: ["discard"],
        discardLabel: "Dismiss",
      };
    }

    case "payment.delete": {
      const now = records.payments[op.paymentId];
      if (item.problem?.kind === "conflict" && now && !now.deleted && !gone) {
        return {
          title: "A payment wasn't deleted",
          body: `${name(now.fromId)} paid ${name(now.toId)} ${money(now.amount)}: someone changed it before your delete reached Hisaab.`,
          actions: ["delete-anyway", "discard"],
          discardLabel: "Keep it",
        };
      }
      return {
        title: "A payment wasn't deleted",
        body: error,
        actions: ["discard"],
        discardLabel: "Dismiss",
      };
    }
  }
}
