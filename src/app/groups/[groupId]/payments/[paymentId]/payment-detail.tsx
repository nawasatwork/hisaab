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
import { PAYMENT_METHOD_LABELS } from "@/domain/payments";
import { formatDay } from "@/lib/dates";
import type { LedgerMember, PaymentDetail, PaymentVersion } from "@/server/ledger";
import { useSyncEngine } from "@/sync/react";
import { SAVE_WAIT_MS, submitter } from "../../submit";
import { PaymentSheet } from "../../payment-sheet";

/** Same fixed zone as the expense history: identical server and browser text. */
const timeFormat = new Intl.DateTimeFormat("en-PK", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Karachi",
});

export function PaymentDetailView({
  userId,
  groupId,
  payment,
}: {
  userId: string;
  groupId: string;
  payment: PaymentDetail;
}) {
  const router = useRouter();
  const engine = useSyncEngine(userId);
  const submit = useMemo(() => submitter(engine, groupId), [engine, groupId]);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();

  const current = payment.history[0]!;
  const members = new Map(payment.members.map((mem) => [mem.id, mem]));
  const name = (id: string, object = false) => nameOf(members.get(id), object);
  const backHref = `/groups/${groupId}`;

  function remove() {
    startTransition(async () => {
      const outcome = await submit.deletePayment(payment.id, current.version, SAVE_WAIT_MS);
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
      toast({ message: "Payment deleted", tone: "positive" });
      router.push(backHref);
    });
  }

  return (
    <div aria-busy={pending || undefined}>
      <Link href={backHref} className="text-sm font-medium text-primary hover:underline">
        ← Back to group
      </Link>

      <div className="mt-3 mb-6">
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {name(current.fromId)} paid {name(current.toId, true)}
        </h1>
        <p className="mt-2">
          <Amount paisa={current.amount} size="lg" tone="neutral" currency={payment.currency} />
        </p>
        <p className="mt-1 text-sm text-muted">
          {[
            "Payment",
            formatDay(current.settledOn),
            current.method && PAYMENT_METHOD_LABELS[current.method],
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {current.note && <p className="mt-2 text-[15px]">“{current.note}”</p>}
      </div>

      {current.deleted ? (
        <p
          role="status"
          className="mb-6 rounded-control bg-surface-sunken px-4 py-3 text-sm text-muted"
        >
          This payment was deleted, so it no longer counts towards balances. Its history stays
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

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-2 text-sm font-medium text-muted">
          History
        </h2>
        <ol className="border-l-2 border-border pl-5">
          {payment.history.map((v, i) => (
            <li key={v.version} className="relative pb-5 last:pb-0">
              <span
                aria-hidden
                className="absolute top-1.5 -left-[27px] size-3 rounded-full border-2 border-surface bg-border-strong"
              />
              <p className="text-[15px]">
                <span className="font-medium">{name(v.authorId)}</span>{" "}
                {v.deleted ? "deleted it" : v.version === 1 ? "recorded it" : "edited it"}
              </p>
              <p className="text-[13px] text-muted">
                <time dateTime={v.createdAt.toISOString()}>{timeFormat.format(v.createdAt)}</time>
              </p>
              {!v.deleted && payment.history[i + 1] && (
                <ul className="mt-1 list-disc pl-4 text-[13px] text-muted">
                  {describePaymentChanges(payment.history[i + 1]!, v, name, payment.currency).map(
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
        title="Delete this payment?"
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
        <PaymentSheet
          key={sheetKey}
          open={editing}
          onClose={() => setEditing(false)}
          groupId={groupId}
          currency={payment.currency}
          members={payment.members}
          initial={{
            paymentId: payment.id,
            version: current.version,
            fromId: current.fromId,
            toId: current.toId,
            amount: current.amount,
            settledOn: current.settledOn,
            method: current.method,
            note: current.note,
          }}
          submit={submit.payment}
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

function nameOf(member: LedgerMember | undefined, object: boolean) {
  if (!member) return "Someone";
  return member.isMe ? (object ? "you" : "You") : member.displayName;
}

function describePaymentChanges(
  before: PaymentVersion,
  after: PaymentVersion,
  name: (id: string, object?: boolean) => string,
  currency: PaymentDetail["currency"],
): string[] {
  const money = (paisa: number) => formatMoney(paisa, { code: currency });
  const method = (v: PaymentVersion) =>
    v.method ? PAYMENT_METHOD_LABELS[v.method] : "not specified";
  const changes: string[] = [];
  if (before.amount !== after.amount) {
    changes.push(`Amount: ${money(before.amount)} → ${money(after.amount)}`);
  }
  if (before.fromId !== after.fromId) {
    changes.push(`Paid by: ${name(before.fromId)} → ${name(after.fromId)}`);
  }
  if (before.toId !== after.toId) {
    changes.push(`Paid to: ${name(before.toId)} → ${name(after.toId)}`);
  }
  if (before.settledOn !== after.settledOn) {
    changes.push(`Date: ${formatDay(before.settledOn)} → ${formatDay(after.settledOn)}`);
  }
  if (before.method !== after.method) changes.push(`How: ${method(before)} → ${method(after)}`);
  if (before.note !== after.note) changes.push("Changed the note");
  return changes.length > 0 ? changes : ["No visible changes"];
}
