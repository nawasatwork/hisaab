"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PencilIcon, TrashIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/domain/money";
import { formatDay } from "@/lib/dates";
import type { ExpenseDetail, ExpenseVersion, LedgerMember } from "@/server/ledger";
import { useSyncEngine } from "@/sync/react";
import { SAVE_WAIT_MS, submitter } from "../../submit";
import { ExpenseSheet } from "../../expense-sheet";

/**
 * Hisaab is used in Pakistan; showing times in one fixed zone also keeps
 * the server render and the browser render identical (no hydration drift).
 */
const timeFormat = new Intl.DateTimeFormat("en-PK", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Karachi",
});

const SPLIT_NAMES = {
  equal: "Split equally",
  shares: "Split by shares",
  percentages: "Split by percentages",
  exact: "Split by amounts",
} as const;

export function ExpenseDetailView({
  userId,
  groupId,
  expense,
}: {
  userId: string;
  groupId: string;
  expense: ExpenseDetail;
}) {
  const router = useRouter();
  const engine = useSyncEngine(userId);
  const submit = useMemo(() => submitter(engine, groupId), [engine, groupId]);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  const current = expense.history[0]!;
  const members = new Map(expense.members.map((m) => [m.id, m]));
  const name = (id: string) => nameOf(members.get(id));
  const backHref = `/groups/${groupId}`;

  function remove() {
    startTransition(async () => {
      const outcome = await submit.deleteExpense(expense.id, current.version, SAVE_WAIT_MS);
      setConfirmDelete(false);
      if (outcome.status === "rejected") {
        toast({ message: outcome.error, tone: "negative" });
        router.refresh();
        return;
      }
      if (outcome.status === "queued") {
        // No connection: stay here (leaving needs the server until M7).
        toast({ message: "It'll be deleted when you're back online." });
        return;
      }
      toast({ message: "Expense deleted", tone: "positive" });
      router.push(backHref);
    });
  }

  return (
    <div aria-busy={pending || undefined}>
      <Link href={backHref} className="text-sm font-medium text-primary hover:underline">
        ← Back to group
      </Link>

      <div className="mt-3 mb-6">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{current.description}</h1>
        <p className="mt-2">
          <Amount paisa={current.amount} size="lg" tone="neutral" currency={expense.currency} />
        </p>
        <p className="mt-1 text-sm text-muted">
          {name(current.payerId)} paid · {formatDay(current.spentOn)} ·{" "}
          {SPLIT_NAMES[current.splitType]}
        </p>
      </div>

      {current.deleted ? (
        <p
          role="status"
          className="mb-6 rounded-control bg-surface-sunken px-4 py-3 text-sm text-muted"
        >
          This expense was deleted, so it no longer counts towards balances. Its history stays
          below.
        </p>
      ) : (
        <div className="mb-6 flex gap-2">
          <Button
            variant="secondary"
            leadingIcon={<PencilIcon size={18} />}
            onClick={() => {
              setSheetKey((k) => k + 1);
              setEditing(true);
            }}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            className="text-negative"
            leadingIcon={<TrashIcon size={18} />}
            onClick={() => setConfirmDelete(true)}
          >
            Delete
          </Button>
        </div>
      )}

      <section aria-labelledby="split-heading" className="mb-8">
        <h2 id="split-heading" className="mb-2 text-sm font-medium text-muted">
          Who owes what
        </h2>
        <ul className="divide-y divide-border overflow-hidden rounded-card bg-surface shadow-card">
          {current.splits.map((s) => (
            <li key={s.memberId} className="flex items-center gap-3 px-4 py-3">
              <span className="min-w-0 flex-1 truncate">{name(s.memberId)}</span>
              {current.splitType === "shares" && (
                <span className="text-[13px] text-muted">
                  {s.weight} {s.weight === 1 ? "share" : "shares"}
                </span>
              )}
              {current.splitType === "percentages" && s.weight !== null && (
                <span className="font-mono text-[13px] text-muted">
                  {(s.weight / 100).toFixed(2)}%
                </span>
              )}
              <Amount paisa={s.amount} size="sm" tone="neutral" currency={expense.currency} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-2 text-sm font-medium text-muted">
          History
        </h2>
        <ol className="space-y-0 border-l-2 border-border pl-5">
          {expense.history.map((v, i) => (
            <li key={v.version} className="relative pb-5 last:pb-0">
              <span
                aria-hidden
                className="absolute top-1.5 -left-[27px] size-3 rounded-full border-2 border-surface bg-border-strong"
              />
              <p className="text-[15px]">
                <span className="font-medium">{name(v.authorId)}</span>{" "}
                {v.deleted ? "deleted it" : v.version === 1 ? "added it" : "edited it"}
              </p>
              <p className="text-[13px] text-muted">
                <time dateTime={v.createdAt.toISOString()}>{timeFormat.format(v.createdAt)}</time>
              </p>
              {!v.deleted && expense.history[i + 1] && (
                <ul className="mt-1 list-disc pl-4 text-[13px] text-muted">
                  {describeChanges(expense.history[i + 1]!, v, name, expense.currency).map(
                    (change) => (
                      <li key={change}>{change}</li>
                    ),
                  )}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this expense?"
        description="It stops counting towards balances. Everyone can still see it in the history, with your name."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={pending} onClick={remove}>
              Delete
            </Button>
          </>
        }
      />

      {!current.deleted && sheetKey > 0 && (
        <ExpenseSheet
          key={sheetKey}
          open={editing}
          onClose={() => setEditing(false)}
          groupId={groupId}
          currency={expense.currency}
          members={expense.members}
          initial={{
            expenseId: expense.id,
            version: current.version,
            description: current.description,
            amount: current.amount,
            payerId: current.payerId,
            spentOn: current.spentOn,
            splitType: current.splitType,
            splits: current.splits,
          }}
          submit={submit.expense}
          onSaved={(_, outcome) => {
            // Show the new version in the history; without a connection it
            // waits on the device and the history catches up later.
            if (outcome === "saved") router.refresh();
          }}
        />
      )}
    </div>
  );
}

function nameOf(member: LedgerMember | undefined) {
  if (!member) return "Someone";
  return member.isMe ? "You" : member.displayName;
}

/** Plain-language differences between two versions, for the history. */
export function describeChanges(
  before: ExpenseVersion,
  after: ExpenseVersion,
  name: (id: string) => string,
  currency: ExpenseDetail["currency"],
): string[] {
  const money = (paisa: number) => formatMoney(paisa, { code: currency });
  const changes: string[] = [];
  if (before.description !== after.description) {
    changes.push(`Description: “${before.description}” → “${after.description}”`);
  }
  if (before.amount !== after.amount) {
    changes.push(`Amount: ${money(before.amount)} → ${money(after.amount)}`);
  }
  if (before.payerId !== after.payerId) {
    changes.push(`Paid by: ${name(before.payerId)} → ${name(after.payerId)}`);
  }
  if (before.spentOn !== after.spentOn) {
    changes.push(`Date: ${formatDay(before.spentOn)} → ${formatDay(after.spentOn)}`);
  }
  const splitKey = (v: ExpenseVersion) =>
    `${v.splitType}|${v.splits.map((s) => `${s.memberId}:${s.amount}:${s.weight}`).join(",")}`;
  if (splitKey(before) !== splitKey(after)) {
    changes.push(
      before.splitType === after.splitType
        ? "Changed who owes what"
        : `${SPLIT_NAMES[before.splitType]} → ${SPLIT_NAMES[after.splitType].toLowerCase()}`,
    );
  }
  return changes.length > 0 ? changes : ["No visible changes"];
}
