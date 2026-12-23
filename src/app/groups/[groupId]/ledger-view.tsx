"use client";

import { m } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Amount } from "@/components/ui/amount";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CheckIcon, PlusIcon } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { springs } from "@/design/motion";
import { usePrefersCalmMotion } from "@/design/reduced-motion";
import { PAYMENT_METHOD_LABELS } from "@/domain/payments";
import type { Payment } from "@/domain/settle";
import { formatDay } from "@/lib/dates";
import type { ExpenseSummary, Ledger, LedgerMember, PaymentSummary } from "@/server/ledger";
import { ExpenseSheet } from "./expense-sheet";
import { PaymentSheet, type PaymentPrefill } from "./payment-sheet";
import { SettleSheet } from "./settle-sheet";

type Open =
  | { kind: "none" }
  | { kind: "expense" }
  /** stale: sent back because a recorded suggestion was out of date. */
  | { kind: "settle"; stale?: boolean }
  | { kind: "payment"; prefill?: PaymentPrefill };

type Activity =
  | { kind: "expense"; day: string; item: ExpenseSummary }
  | { kind: "payment"; day: string; item: PaymentSummary };

/**
 * The money half of the group screen: your balance, settling up, the
 * activity list (expenses and payments), and everyone's balances. Balances
 * are derived on the server from the latest versions; after a save the page
 * revalidates and the digits roll to their new values.
 */
export function LedgerView({
  groupId,
  groupName,
  groupUrl,
  ledger,
}: {
  groupId: string;
  groupName: string;
  groupUrl: string;
  ledger: Ledger;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Open>({ kind: "none" });
  // What the list showed when it first appeared: anything else is new, and
  // slides in (live updates from others, or your own additions).
  const [initialIds] = useState(
    () => new Set([...ledger.expenses, ...ledger.payments].map((item) => item.id)),
  );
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

  const activity: Activity[] = [
    ...ledger.expenses.map((item) => ({ kind: "expense" as const, day: item.spentOn, item })),
    ...ledger.payments.map((item) => ({ kind: "payment" as const, day: item.settledOn, item })),
  ].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));

  return (
    <>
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
            {activity.map((a) =>
              a.kind === "expense" ? (
                <ListRow
                  key={a.item.id}
                  enter={!initialIds.has(a.item.id)}
                  title={a.item.description}
                  subtitle={`${label(names.get(a.item.payerId))} paid · ${formatDay(a.day)}${
                    a.item.edited ? " · edited" : ""
                  }`}
                  trailing={
                    <ExpenseTrailing expense={a.item} meId={me?.id} currency={ledger.currency} />
                  }
                  onSelect={() => router.push(`/groups/${groupId}/expenses/${a.item.id}`)}
                />
              ) : (
                <ListRow
                  key={a.item.id}
                  enter={!initialIds.has(a.item.id)}
                  leading={
                    <span
                      aria-hidden
                      className="flex size-8 items-center justify-center rounded-full bg-primary-soft text-primary"
                    >
                      <CheckIcon size={16} />
                    </span>
                  }
                  title={`${label(names.get(a.item.fromId))} paid ${label(names.get(a.item.toId), true)}`}
                  subtitle={[
                    "Payment",
                    formatDay(a.day),
                    a.item.method ? PAYMENT_METHOD_LABELS[a.item.method] : null,
                    a.item.edited ? "edited" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={
                    <Amount
                      paisa={a.item.amount}
                      size="sm"
                      tone="neutral"
                      currency={ledger.currency}
                      roll={false}
                    />
                  }
                  onSelect={() => router.push(`/groups/${groupId}/payments/${a.item.id}`)}
                />
              ),
            )}
          </ul>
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
                prefill: { fromId: p.from, toId: p.to, amount: p.amount, basedOnSeq: ledger.seq },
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
            prefill={open.kind === "payment" ? open.prefill : undefined}
            onStale={() => {
              // Fetch the new balances; the settle sheet recomputes from them.
              router.refresh();
              setOpen({ kind: "settle", stale: true });
            }}
          />
        </>
      )}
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

/** The amount, and what it means for the viewer: lent, borrowed, or not involved. */
function ExpenseTrailing({
  expense,
  meId,
  currency,
}: {
  expense: ExpenseSummary;
  meId: string | undefined;
  currency: Ledger["currency"];
}) {
  const iPaid = expense.payerId === meId;
  const effect = iPaid ? expense.amount - expense.myShare : -expense.myShare;
  return (
    <span className="flex flex-col items-end">
      <Amount paisa={expense.amount} size="sm" tone="neutral" currency={currency} roll={false} />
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
  );
}
