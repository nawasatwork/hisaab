"use client";

import { useMemo } from "react";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import type { Currency } from "@/domain/currency";
import { formatMoney } from "@/domain/money";
import { suggestPayments, type Payment } from "@/domain/settle";
import { whatsappReminderUrl } from "@/lib/whatsapp";
import type { Balance, LedgerMember } from "@/server/ledger";

type Props = {
  open: boolean;
  /** Reopened because a recorded suggestion was out of date. */
  stale?: boolean;
  onClose: () => void;
  currency: Currency;
  groupName: string;
  groupUrl: string;
  balances: Balance[];
  members: LedgerMember[];
  onRecord: (payment: Payment) => void;
  onRecordOther: () => void;
};

/**
 * The fewest payments that settle the whole group (ADR 0010), computed from
 * the balances by the same pure function the tests prove optimal. They are
 * suggestions: nothing is stored until someone records a payment.
 */
export function SettleSheet({
  open,
  stale = false,
  onClose,
  currency,
  groupName,
  groupUrl,
  balances,
  members,
  onRecord,
  onRecordOther,
}: Props) {
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const suggestions = useMemo(
    () => suggestPayments(Object.fromEntries(balances.map((b) => [b.id, b.balance]))),
    [balances],
  );
  const name = (id: string) => {
    const m = byId.get(id);
    return m ? (m.isMe ? "You" : m.displayName) : "Someone";
  };

  return (
    <Sheet open={open} onClose={onClose} title="Settle up">
      {stale && (
        <p role="status" className="mb-3 rounded-control bg-surface-sunken px-3 py-2 text-sm">
          The balances just changed, so nothing was recorded. These suggestions are up to date.
        </p>
      )}
      {suggestions.length === 0 ? (
        <p className="py-6 text-center text-[15px] text-muted">Everyone is settled up.</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">
            {suggestions.length === 1
              ? "One payment settles the whole group."
              : `${suggestions.length} payments settle the whole group. That's the fewest possible.`}
          </p>
          <ul className="divide-y divide-border rounded-card border border-border">
            {suggestions.map((p) => {
              const creditor = byId.get(p.to);
              const debtor = byId.get(p.from);
              const canRemind = creditor?.isMe && debtor;
              return (
                <li key={`${p.from}-${p.to}`} className="px-3 py-3">
                  <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 text-[15px]">
                      <span className="font-medium">{name(p.from)}</span>
                      {debtor?.isMe ? " pay " : " pays "}
                      <span className="font-medium">{name(p.to)}</span>
                    </span>
                    <Amount paisa={p.amount} size="sm" tone="neutral" currency={currency} />
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Button variant="secondary" onClick={() => onRecord(p)}>
                      Record
                    </Button>
                    {canRemind && (
                      <a
                        href={whatsappReminderUrl({
                          debtorName: debtor.displayName,
                          amount: formatMoney(p.amount, { code: currency }),
                          groupName,
                          groupUrl,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-11 items-center rounded-control px-4 text-[15px] font-medium text-primary hover:bg-surface-sunken"
                      >
                        Remind on WhatsApp
                        <span className="sr-only"> (opens WhatsApp)</span>
                      </a>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Button variant="ghost" className="mt-3 w-full" onClick={onRecordOther}>
        Record a different payment
      </Button>
    </Sheet>
  );
}
