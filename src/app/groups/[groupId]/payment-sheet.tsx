"use client";

import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { CURRENCY_LABELS, type Currency } from "@/domain/currency";
import { paisaToInput, parseMoney } from "@/domain/money";
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from "@/domain/payments";
import { localToday } from "@/lib/dates";
import type { LedgerMember } from "@/server/ledger";
import { savePayment } from "@/server/payment-actions";

/** An existing payment, to edit. */
export type PaymentDraft = {
  paymentId: string;
  version: number;
  fromId: string;
  toId: string;
  amount: number;
  settledOn: string;
  method: PaymentMethod | null;
  note: string | null;
};

/**
 * A suggestion to start from: who pays whom, and how much, and the ledger
 * seq it was worked out from (the database refuses if that's out of date).
 */
export type PaymentPrefill = { fromId: string; toId: string; amount: number; basedOnSeq: number };

type Props = {
  open: boolean;
  onClose: () => void;
  groupId: string;
  currency: Currency;
  members: LedgerMember[];
  initial?: PaymentDraft | undefined;
  prefill?: PaymentPrefill | undefined;
  onSaved?: (paymentId: string) => void;
  /** The suggestion this started from is out of date: show fresh ones. */
  onStale?: () => void;
};

const nameOf = (m: LedgerMember) =>
  `${m.isMe ? `${m.displayName} (you)` : m.displayName}${m.hasLeft ? " (left)" : ""}`;

/**
 * Record that someone paid someone back, or edit such a record. Any member
 * may record for anyone (ghosts can't record for themselves); a suggestion
 * from "Settle up" arrives prefilled, and the amount can be changed for a
 * partial payment.
 */
export function PaymentSheet({
  open,
  onClose,
  groupId,
  currency,
  members,
  initial,
  prefill,
  onSaved,
  onStale,
}: Props) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  // The idempotency key: fixed for the life of this form.
  const [paymentId] = useState(() => initial?.paymentId ?? crypto.randomUUID());

  const people = useMemo(() => {
    const onPayment = new Set(initial ? [initial.fromId, initial.toId] : []);
    return members.filter((m) => !m.hasLeft || onPayment.has(m.id));
  }, [members, initial]);
  const me = people.find((m) => m.isMe);
  const start = initial ?? prefill;

  const [fromId, setFromId] = useState(start?.fromId ?? me?.id ?? people[0]?.id ?? "");
  const [toId, setToId] = useState(
    start?.toId ?? people.find((p) => p.id !== (start?.fromId ?? me?.id))?.id ?? "",
  );
  const [amountText, setAmountText] = useState(start ? paisaToInput(start.amount) : "");
  const [settledOn, setSettledOn] = useState(initial?.settledOn ?? localToday());
  const [method, setMethod] = useState<PaymentMethod | "">(initial?.method ?? "");
  const [note, setNote] = useState(initial?.note ?? "");

  const amount = parseMoney(amountText);

  function submit() {
    if (fromId === toId) return setError("Choose two different people.");
    if (amount === null) return setError("Enter the amount.");
    setError(undefined);
    startTransition(async () => {
      const result = await savePayment({
        groupId,
        paymentId,
        expectedVersion: initial?.version ?? null,
        basedOnSeq: initial ? null : (prefill?.basedOnSeq ?? null),
        fromId,
        toId,
        amount,
        settledOn,
        method: method || null,
        note: note.trim() || null,
      });
      if (!result.ok) {
        if (result.stale && onStale) return onStale();
        setError(result.error);
        return;
      }
      toast({ message: initial ? "Payment saved" : "Payment recorded", tone: "positive" });
      onSaved?.(result.paymentId);
      onClose();
    });
  }

  return (
    <Sheet open={open} onClose={onClose} title={initial ? "Edit payment" : "Record a payment"}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Select label="Who paid" value={fromId} onChange={(e) => setFromId(e.target.value)}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {nameOf(p)}
              </option>
            ))}
          </Select>
          <Select label="To whom" value={toId} onChange={(e) => setToId(e.target.value)}>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {nameOf(p)}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Input
            label="Amount"
            name="amount"
            inputMode="decimal"
            placeholder="0"
            prefix={CURRENCY_LABELS[currency]}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            autoComplete="off"
            required
            className="font-mono"
            {...(amountText && amount === null
              ? { error: "Use a number with at most 2 decimals." }
              : {})}
          />
          <Input
            label="Date"
            name="settledOn"
            type="date"
            value={settledOn}
            max={localToday()}
            min="2000-01-01"
            onChange={(e) => setSettledOn(e.target.value || localToday())}
            required
          />
        </div>
        <Select
          label="How (optional)"
          value={method}
          onChange={(e) => setMethod(e.target.value as PaymentMethod | "")}
        >
          <option value="">Not specified</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {PAYMENT_METHOD_LABELS[m]}
            </option>
          ))}
        </Select>
        <Input
          label="Note (optional)"
          name="note"
          value={note}
          maxLength={100}
          onChange={(e) => setNote(e.target.value)}
          autoComplete="off"
        />
        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}
        <p className="text-[13px] text-muted">
          Hisaab only keeps the record. It never moves money.
        </p>
        <Button type="submit" size="lg" className="w-full" loading={pending} haptic>
          {initial ? "Save changes" : "Record payment"}
        </Button>
      </form>
    </Sheet>
  );
}
