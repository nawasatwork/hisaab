"use client";

import { m } from "motion/react";
import { useRouter } from "next/navigation";
import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import { Amount } from "@/components/ui/amount";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CheckIcon, ClockIcon, PlusIcon } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { springs } from "@/design/motion";
import { usePrefersCalmMotion } from "@/design/reduced-motion";
import { PAYMENT_METHOD_LABELS } from "@/domain/payments";
import type { Payment } from "@/domain/settle";
import { computeSplit, splitWeights } from "@/domain/splits";
import { formatDay } from "@/lib/dates";
import type { ExpenseSummary, Ledger, LedgerMember, PaymentSummary } from "@/server/ledger";
import type { Op } from "@/sync/protocol";
import { ACTIVITY_PAGE, type DeviceLedger, type OutboxItem, type Overlaid } from "@/sync/state";
import { ExpenseSheet, type ExpenseDraft } from "./expense-sheet";
import { PaymentSheet, type PaymentDraft, type PaymentPrefill } from "./payment-sheet";
import { describeProblem, type ProblemAction } from "./problem-copy";
import { SettleSheet } from "./settle-sheet";
import type { Submitter } from "./submit";

type Open =
  | { kind: "none" }
  /** A new expense, or one being edited (offline, or "edit again" after a conflict). */
  | { kind: "expense"; draft?: ExpenseDraft; replaces?: number }
  /** stale: sent back because a recorded suggestion was out of date. */
  | { kind: "settle"; stale?: boolean }
  | { kind: "payment"; prefill?: PaymentPrefill; draft?: PaymentDraft };

type Activity =
  | { kind: "expense"; day: string; item: ExpenseSummary }
  | { kind: "payment"; day: string; item: PaymentSummary };

/** What the ledger screen can ask the sync engine to do with a refused change. */
export type ProblemHandlers = {
  discard: (n: number) => void;
  resend: (n: number, op: Op) => void;
};

/**
 * The money half of the group screen: your balance, settling up, the
 * activity list (expenses and payments), and everyone's balances. Everything
 * is worked out on the device from its copy plus your queued changes (ADR
 * 0012), so it keeps working without a connection; rows that haven't reached
 * the server yet say so.
 */
export function LedgerView({
  groupId,
  groupName,
  groupUrl,
  ledger,
  records,
  submit,
  online,
  problems,
}: {
  groupId: string;
  groupName: string;
  groupUrl: string;
  ledger: DeviceLedger;
  records: Overlaid;
  submit: Submitter;
  online: boolean;
  problems: ProblemHandlers;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Open>({ kind: "none" });
  // What the list showed when it first appeared: anything else is new, and
  // slides in (live updates from others, or your own additions). Rows
  // revealed by "Show earlier" join it: they're old, not new.
  const [initialIds, setInitialIds] = useState(
    () => new Set([...ledger.expenses, ...ledger.payments].map((item) => item.id)),
  );
  const [shown, setShown] = useState(ACTIVITY_PAGE);
  // A fresh key per opening gives every new record a fresh id and form.
  const [formKey, setFormKey] = useState(0);
  const names = new Map(ledger.members.map((mem) => [mem.id, mem]));
  const me = ledger.members.find((mem) => mem.isMe);
  const myBalance = ledger.balances.find((b) => b.isMe)?.balance ?? 0;
  const hasActivity = ledger.expenses.length + ledger.payments.length > 0;
  const allSettled = hasActivity && ledger.balances.every((b) => b.balance === 0);
  const close = () => setOpen({ kind: "none" });

  function show(next: Open) {
    setFormKey((k) => k + 1);
    setOpen(next);
  }

  /** The editor for an expense as the device has it (history needs a connection). */
  function editExpenseHere(id: string) {
    const record = records.expenses[id];
    if (!record) return;
    show({
      kind: "expense",
      draft: {
        expenseId: record.id,
        version: record.version,
        description: record.description,
        amount: record.amount,
        payerId: record.payerId,
        spentOn: record.spentOn,
        splitType: record.splitType,
        splits: record.splits,
      },
    });
  }

  function editPaymentHere(id: string) {
    const record = records.payments[id];
    if (!record) return;
    show({
      kind: "payment",
      draft: {
        paymentId: record.id,
        version: record.version,
        fromId: record.fromId,
        toId: record.toId,
        amount: record.amount,
        settledOn: record.settledOn,
        method: record.method,
        note: record.note,
      },
    });
  }

  function act(item: OutboxItem, action: ProblemAction) {
    const op = item.op;
    switch (action) {
      case "discard":
        return problems.discard(item.n);
      case "record-anyway":
        if (op.kind === "payment.save") {
          problems.resend(item.n, {
            ...op,
            opId: crypto.randomUUID(),
            input: { ...op.input, basedOnSeq: null, expectedChanges: [] },
          });
        }
        return;
      case "delete-anyway": {
        if (op.kind === "expense.delete") {
          const now = records.expenses[op.expenseId];
          if (now)
            problems.resend(item.n, {
              ...op,
              opId: crypto.randomUUID(),
              expectedVersion: now.version,
            });
        } else if (op.kind === "payment.delete") {
          const now = records.payments[op.paymentId];
          if (now)
            problems.resend(item.n, {
              ...op,
              opId: crypto.randomUUID(),
              expectedVersion: now.version,
            });
        }
        return;
      }
      case "edit-again": {
        if (op.kind !== "expense.save") return;
        const now = records.expenses[op.input.expenseId];
        if (!now) return;
        const allocation = computeSplit(op.input.amount, op.input.split);
        const members = Object.keys(allocation);
        const weights = splitWeights(op.input.split, members);
        return show({
          kind: "expense",
          replaces: item.n,
          draft: {
            expenseId: now.id,
            version: now.version, // on top of their version
            description: op.input.description,
            amount: op.input.amount,
            payerId: op.input.payerId,
            spentOn: op.input.spentOn,
            splitType: op.input.split.type,
            splits: members.map((id, i) => ({
              memberId: id,
              amount: allocation[id]!,
              weight: weights ? weights[i]! : null,
            })),
          },
        });
      }
    }
  }

  const activity: Activity[] = [
    ...ledger.expenses.map((item) => ({ kind: "expense" as const, day: item.spentOn, item })),
    ...ledger.payments.map((item) => ({ kind: "payment" as const, day: item.settledOn, item })),
  ].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  const waiting = (id: string) => ledger.pendingIds.has(id);

  // Rows are memoized (ADR 0013): each change to the device copy re-renders
  // this screen, and on a slow phone 50 rows each time is most of the cost.
  // Their tap handlers must therefore keep their identity across renders;
  // the latest state is read through a ref when the tap happens.
  const latest = useRef({ online, groupId, editExpenseHere, editPaymentHere, router });
  useLayoutEffect(() => {
    latest.current = { online, groupId, editExpenseHere, editPaymentHere, router };
  });
  const selectExpense = useCallback((id: string) => {
    const l = latest.current;
    // History lives on the server; without a connection, edit what's here.
    if (l.online) l.router.push(`/groups/${l.groupId}/expenses/${id}`);
    else l.editExpenseHere(id);
  }, []);
  const selectPayment = useCallback((id: string) => {
    const l = latest.current;
    if (l.online) l.router.push(`/groups/${l.groupId}/payments/${id}`);
    else l.editPaymentHere(id);
  }, []);

  return (
    <>
      {ledger.problems.length > 0 && (
        <section aria-labelledby="problems-heading" className="mb-6">
          <h2 id="problems-heading" className="sr-only">
            Changes that need your attention
          </h2>
          <ul className="space-y-3">
            {ledger.problems.map((item) => {
              const copy = describeProblem(
                item,
                records,
                (id) => label(names.get(id)),
                ledger.currency,
              );
              return (
                <li
                  key={item.n}
                  className="rounded-card border border-negative/30 bg-surface p-4 shadow-card"
                >
                  <p className="font-medium">{copy.title}</p>
                  <p className="mt-1 text-sm text-muted">{copy.body}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {copy.actions.map((action) => (
                      <Button
                        key={action}
                        variant={action === "discard" ? "ghost" : "secondary"}
                        onClick={() => act(item, action)}
                      >
                        {action === "discard"
                          ? copy.discardLabel
                          : action === "edit-again"
                            ? "Make my change again"
                            : action === "record-anyway"
                              ? "Record anyway"
                              : "Delete anyway"}
                      </Button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section
        aria-labelledby="my-balance-heading"
        className="mb-6 rounded-card bg-surface p-5 shadow-card"
      >
        <h2 id="my-balance-heading" className="text-sm font-medium text-muted">
          {myBalance > 0 ? "You're owed" : myBalance < 0 ? "You owe" : "Your balance"}
        </h2>
        <p className="mt-1 flex items-center gap-3">
          <Amount
            paisa={Math.abs(myBalance)}
            size="lg"
            tone={myBalance > 0 ? "positive" : myBalance < 0 ? "negative" : "neutral"}
            currency={ledger.currency}
            announce
          />
          {allSettled && <SettledMark />}
        </p>
        <p className="mt-1 text-sm text-muted">
          {allSettled
            ? "Everyone is settled up."
            : myBalance === 0
              ? hasActivity
                ? "You're square with the group."
                : "Add the first expense to get started."
              : myBalance > 0
                ? "The group owes you this in total."
                : "You owe the group this in total."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            leadingIcon={<PlusIcon size={18} />}
            haptic
            onClick={() => show({ kind: "expense" })}
          >
            Add expense
          </Button>
          {hasActivity && !allSettled && (
            <Button variant="secondary" onClick={() => show({ kind: "settle" })}>
              Settle up
            </Button>
          )}
        </div>
      </section>

      <section aria-labelledby="activity-heading" className="mb-8">
        <h2 id="activity-heading" className="mb-2 text-sm font-medium text-muted">
          Activity
        </h2>
        {!hasActivity ? (
          <div className="rounded-card bg-surface shadow-card">
            <EmptyState
              title="No expenses yet"
              body="Add what someone paid for, and Hisaab works out who owes whom, to the paisa."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
            {activity
              .slice(0, shown)
              .map((a) =>
                a.kind === "expense" ? (
                  <ExpenseRow
                    key={a.item.id}
                    id={a.item.id}
                    enter={!initialIds.has(a.item.id)}
                    title={a.item.description}
                    subtitle={`${label(names.get(a.item.payerId))} paid · ${formatDay(a.day)}${
                      a.item.edited ? " · edited" : ""
                    }`}
                    waiting={waiting(a.item.id)}
                    amount={a.item.amount}
                    effect={
                      a.item.payerId === me?.id ? a.item.amount - a.item.myShare : -a.item.myShare
                    }
                    currency={ledger.currency}
                    onSelect={selectExpense}
                  />
                ) : (
                  <PaymentRow
                    key={a.item.id}
                    id={a.item.id}
                    enter={!initialIds.has(a.item.id)}
                    title={`${label(names.get(a.item.fromId))} paid ${label(names.get(a.item.toId), true)}`}
                    subtitle={[
                      "Payment",
                      formatDay(a.day),
                      a.item.method ? PAYMENT_METHOD_LABELS[a.item.method] : null,
                      a.item.edited ? "edited" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    waiting={waiting(a.item.id)}
                    amount={a.item.amount}
                    currency={ledger.currency}
                    onSelect={selectPayment}
                  />
                ),
              )}
          </ul>
        )}
        {activity.length > shown && (
          <div className="mt-3 flex justify-center">
            <Button
              variant="secondary"
              onClick={() => {
                setInitialIds(new Set(activity.map((a) => a.item.id)));
                setShown((n) => n + ACTIVITY_PAGE);
              }}
            >
              Show earlier ({activity.length - shown} more)
            </Button>
          </div>
        )}
      </section>

      {hasActivity && (
        <section aria-labelledby="balances-heading" className="mb-8">
          <h2 id="balances-heading" className="mb-2 text-sm font-medium text-muted">
            Balances
          </h2>
          <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
            {ledger.balances.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                <AvatarStack names={[b.displayName]} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {b.isMe ? `${b.displayName} (you)` : b.displayName}
                  </span>
                  <span className="block text-[13px] text-muted">
                    {b.hasLeft
                      ? "Left the group"
                      : b.balance > 0
                        ? "Is owed"
                        : b.balance < 0
                          ? "Owes"
                          : "Settled"}
                  </span>
                </span>
                <Amount paisa={b.balance} signed currency={ledger.currency} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Sheets mount from their first opening, so they can animate closed. */}
      {formKey > 0 && (
        <>
          <ExpenseSheet
            key={`expense-${formKey}`}
            open={open.kind === "expense"}
            onClose={close}
            groupId={groupId}
            currency={ledger.currency}
            members={ledger.members}
            initial={open.kind === "expense" ? open.draft : undefined}
            submit={submit.expense}
            onSaved={() => {
              // "Make my change again" replaces the refused change.
              if (open.kind === "expense" && open.replaces !== undefined) {
                problems.discard(open.replaces);
              }
            }}
          />
          <SettleSheet
            open={open.kind === "settle"}
            stale={open.kind === "settle" && open.stale === true}
            onClose={close}
            currency={ledger.currency}
            groupName={groupName}
            groupUrl={groupUrl}
            balances={ledger.balances}
            members={ledger.members}
            onRecord={(p: Payment) =>
              show({
                kind: "payment",
                prefill: {
                  fromId: p.from,
                  toId: p.to,
                  amount: p.amount,
                  basedOnSeq: ledger.seq,
                  expectedChanges: [...ledger.pendingIds].map((id) => ({
                    id,
                    version: (records.expenses[id] ?? records.payments[id])!.version,
                  })),
                },
              })
            }
            onRecordOther={() => show({ kind: "payment" })}
          />
          <PaymentSheet
            key={`payment-${formKey}`}
            open={open.kind === "payment"}
            onClose={close}
            groupId={groupId}
            currency={ledger.currency}
            members={ledger.members}
            initial={open.kind === "payment" ? open.draft : undefined}
            prefill={open.kind === "payment" ? open.prefill : undefined}
            submit={submit.payment}
            onStale={() => {
              // The device pulls the new balances as part of the failed
              // save's run; the settle sheet recomputes from them.
              setOpen({ kind: "settle", stale: true });
            }}
          />
        </>
      )}
    </>
  );
}

function Subtitle({ text, waiting }: { text: string; waiting: boolean }) {
  if (!waiting) return <>{text}</>;
  return (
    <>
      {text} ·{" "}
      <span className="inline-flex items-center gap-1 align-[-2px] text-ink">
        <ClockIcon size={13} />
        Waiting to send
      </span>
    </>
  );
}

function label(member: LedgerMember | undefined, object = false) {
  if (!member) return "someone";
  return member.isMe ? (object ? "you" : "You") : member.displayName;
}

/**
 * The "all settled" moment: a tick that draws itself once. Calm motion
 * shows it at once. Decorative: the sentence below says it in words.
 */
function SettledMark() {
  const calm = usePrefersCalmMotion();
  return (
    <span
      aria-hidden
      className="flex size-9 items-center justify-center rounded-full bg-primary-soft text-primary"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
      >
        <m.path
          d="M5 12.5l4.5 4.5L19 7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={calm ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={springs.smooth}
        />
      </svg>
    </span>
  );
}

type RowProps = {
  id: string;
  enter: boolean;
  title: string;
  subtitle: string;
  waiting: boolean;
  amount: number;
  currency: Ledger["currency"];
  onSelect: (id: string) => void;
};

/** An expense, and what it means for the viewer: lent, borrowed, or not involved. */
const ExpenseRow = memo(function ExpenseRow({
  id,
  enter,
  title,
  subtitle,
  waiting,
  amount,
  effect,
  currency,
  onSelect,
}: RowProps & { effect: number }) {
  return (
    <ListRow
      enter={enter}
      title={title}
      subtitle={<Subtitle text={subtitle} waiting={waiting} />}
      trailing={
        <span className="flex flex-col items-end">
          <Amount paisa={amount} size="sm" tone="neutral" currency={currency} roll={false} />
          <span className="text-[12px] text-muted">
            {effect === 0 ? (
              "not involved"
            ) : (
              <>
                {effect > 0 ? "you lent " : "you borrowed "}
                <Amount
                  paisa={Math.abs(effect)}
                  size="sm"
                  tone={effect > 0 ? "positive" : "negative"}
                  currency={currency}
                  roll={false}
                  className="text-[12px]"
                />
              </>
            )}
          </span>
        </span>
      }
      onSelect={() => onSelect(id)}
    />
  );
});

const PaymentRow = memo(function PaymentRow({
  id,
  enter,
  title,
  subtitle,
  waiting,
  amount,
  currency,
  onSelect,
}: RowProps) {
  return (
    <ListRow
      enter={enter}
      leading={
        <span
          aria-hidden
          className="flex size-8 items-center justify-center rounded-full bg-primary-soft text-primary"
        >
          <CheckIcon size={16} />
        </span>
      }
      title={title}
      subtitle={<Subtitle text={subtitle} waiting={waiting} />}
      trailing={<Amount paisa={amount} size="sm" tone="neutral" currency={currency} roll={false} />}
      onSelect={() => onSelect(id)}
    />
  );
});
