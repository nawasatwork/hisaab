"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Amount } from "@/components/ui/amount";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PlusIcon } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { formatDay } from "@/lib/dates";
import type { ExpenseSummary, Ledger, LedgerMember } from "@/server/ledger";
import { ExpenseSheet } from "./expense-sheet";

/**
 * The money half of the group screen: your balance, the expense list, and
 * everyone's balances. Balances are derived on the server from the latest
 * expense versions; after a save the page revalidates and the digits roll
 * to their new values.
 */
export function LedgerView({ groupId, ledger }: { groupId: string; ledger: Ledger }) {
  const router = useRouter();
  // A fresh key per opening gives every new expense a fresh id and form.
  const [sheetKey, setSheetKey] = useState(0);
  const [open, setOpen] = useState(false);
  const names = new Map(ledger.members.map((m) => [m.id, m]));
  const me = ledger.members.find((m) => m.isMe);
  const myBalance = ledger.balances.find((b) => b.isMe)?.balance ?? 0;

  function openSheet() {
    setSheetKey((k) => k + 1);
    setOpen(true);
  }

  return (
    <>
      <section
        aria-labelledby="my-balance-heading"
        className="mb-6 rounded-card bg-surface p-5 shadow-card"
      >
        <h2 id="my-balance-heading" className="text-sm font-medium text-muted">
          {myBalance > 0 ? "You're owed" : myBalance < 0 ? "You owe" : "Your balance"}
        </h2>
        <p className="mt-1">
          <Amount
            paisa={Math.abs(myBalance)}
            size="lg"
            tone={myBalance > 0 ? "positive" : myBalance < 0 ? "negative" : "neutral"}
            currency={ledger.currency}
            announce
          />
        </p>
        <p className="mt-1 text-sm text-muted">
          {myBalance === 0
            ? ledger.expenses.length > 0
              ? "All square with the group."
              : "Add the first expense to get started."
            : myBalance > 0
              ? "The group owes you this in total."
              : "You owe the group this in total."}
        </p>
        <Button className="mt-4" leadingIcon={<PlusIcon size={18} />} haptic onClick={openSheet}>
          Add expense
        </Button>
      </section>

      <section aria-labelledby="expenses-heading" className="mb-8">
        <h2 id="expenses-heading" className="mb-2 text-sm font-medium text-muted">
          Expenses
        </h2>
        {ledger.expenses.length === 0 ? (
          <div className="rounded-card bg-surface shadow-card">
            <EmptyState
              title="No expenses yet"
              body="Add what someone paid for, and Hisaab works out who owes whom, to the paisa."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
            {ledger.expenses.map((e) => (
              <ListRow
                key={e.id}
                title={e.description}
                subtitle={`${payerLabel(names.get(e.payerId))} paid · ${formatDay(e.spentOn)}${
                  e.edited ? " · edited" : ""
                }`}
                trailing={<ExpenseTrailing expense={e} meId={me?.id} currency={ledger.currency} />}
                onSelect={() => router.push(`/groups/${groupId}/expenses/${e.id}`)}
              />
            ))}
          </ul>
        )}
      </section>

      {ledger.expenses.length > 0 && (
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

      {/* Mounted from the first opening on, so it can animate closed. */}
      {sheetKey > 0 && (
        <ExpenseSheet
          key={sheetKey}
          open={open}
          onClose={() => setOpen(false)}
          groupId={groupId}
          currency={ledger.currency}
          members={ledger.members}
        />
      )}
    </>
  );
}

function payerLabel(member: LedgerMember | undefined) {
  if (!member) return "Someone";
  return member.isMe ? "You" : member.displayName;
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
