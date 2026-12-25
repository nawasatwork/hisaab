"use client";

import { useId, useMemo, useState, useTransition } from "react";
import { Amount } from "@/components/ui/amount";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { CURRENCY_LABELS, type Currency } from "@/domain/currency";
import { formatMoney, paisaToInput, parseMoney } from "@/domain/money";
import {
  computeSplit,
  FULL_PERCENT_BP,
  SplitError,
  type Allocation,
  type SplitSpec,
  type SplitType,
} from "@/domain/splits";
import { localToday } from "@/lib/dates";
import { cn } from "@/lib/cn";
import type { LedgerMember, SplitLine } from "@/server/ledger";
import type { ExpenseInput } from "@/sync/protocol";
import { SAVE_WAIT_MS, type Submit } from "./submit";

/** An existing expense, to edit. */
export type ExpenseDraft = {
  expenseId: string;
  version: number;
  description: string;
  amount: number;
  payerId: string;
  spentOn: string;
  splitType: SplitType;
  splits: SplitLine[];
};

type Props = {
  open: boolean;
  onClose: () => void;
  groupId: string;
  currency: Currency;
  members: LedgerMember[];
  initial?: ExpenseDraft | undefined;
  /** Hands the change to the sync engine (ADR 0012). */
  submit: Submit<ExpenseInput>;
  /** Saved, or kept on this device to send later ("queued"). */
  onSaved?: (expenseId: string, outcome: "saved" | "queued") => void;
};

const TYPES: { value: SplitType; label: string }[] = [
  { value: "equal", label: "Equally" },
  { value: "shares", label: "Shares" },
  { value: "percentages", label: "%" },
  { value: "exact", label: "Amounts" },
];

type Remainder = { unit: "money" | "percent"; value: number };
type Evaluated = {
  spec?: SplitSpec;
  allocation?: Allocation;
  problem?: string;
  remainder?: Remainder;
};

/** Per-member text inputs for one split type, keyed by member id. */
type Fields = Record<string, string>;

function initialFields(initial: ExpenseDraft | undefined, type: SplitType): Fields {
  if (!initial || initial.splitType !== type) return {};
  return Object.fromEntries(
    initial.splits.map((s) => [
      s.memberId,
      type === "shares"
        ? String(s.weight ?? 1)
        : type === "percentages"
          ? paisaToInput(s.weight ?? 0) // basis points use the same 2-decimal shape
          : paisaToInput(s.amount),
    ]),
  );
}

/**
 * Add or edit an expense. The split is previewed live with the same pure
 * maths the server runs, so what you see is exactly what gets saved, down
 * to which person carries the leftover paisa.
 */
export function ExpenseSheet({
  open,
  onClose,
  groupId,
  currency,
  members,
  initial,
  submit: send,
  onSaved,
}: Props) {
  const toast = useToast();
  const formId = useId();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  // The idempotency key: fixed for the life of this form, so a double tap or
  // a retried request can only ever create one expense.
  const [expenseId] = useState(() => initial?.expenseId ?? crypto.randomUUID());

  // Active members, plus anyone who has left but is already on this expense.
  const people = useMemo(() => {
    const onExpense = new Set(
      initial ? [initial.payerId, ...initial.splits.map((s) => s.memberId)] : [],
    );
    return members.filter((m) => !m.hasLeft || onExpense.has(m.id));
  }, [members, initial]);
  const me = people.find((m) => m.isMe);

  const [description, setDescription] = useState(initial?.description ?? "");
  const [amountText, setAmountText] = useState(initial ? paisaToInput(initial.amount) : "");
  const [payerId, setPayerId] = useState(initial?.payerId ?? me?.id ?? people[0]?.id ?? "");
  const [spentOn, setSpentOn] = useState(initial?.spentOn ?? localToday());
  const [type, setType] = useState<SplitType>(initial?.splitType ?? "equal");
  const [included, setIncluded] = useState<Set<string>>(
    () =>
      new Set(
        initial?.splitType === "equal"
          ? initial.splits.map((s) => s.memberId)
          : people.filter((p) => !p.hasLeft).map((p) => p.id),
      ),
  );
  const [shares, setShares] = useState<Fields>(() => initialFields(initial, "shares"));
  const [percents, setPercents] = useState<Fields>(() => initialFields(initial, "percentages"));
  const [exact, setExact] = useState<Fields>(() => initialFields(initial, "exact"));

  const amount = parseMoney(amountText);
  const label = CURRENCY_LABELS[currency];

  const evaluated = useMemo<Evaluated>(() => {
    const pick = (fields: Fields, parse: (text: string) => number | null) =>
      Object.fromEntries(
        people
          .map((p) => [p.id, parse(fields[p.id] ?? "")] as const)
          .filter((entry): entry is readonly [string, number] => entry[1] !== null && entry[1] > 0),
      );

    let spec: SplitSpec;
    let remainder: Remainder | undefined;
    switch (type) {
      case "equal":
        spec = { type, members: people.filter((p) => included.has(p.id)).map((p) => p.id) };
        break;
      case "shares":
        spec = {
          type,
          shares: pick(shares, (t) => (/^\d{1,3}$/.test(t.trim()) ? Number(t) : null)),
        };
        break;
      case "percentages": {
        const basisPoints = pick(percents, parseMoney);
        const sum = Object.values(basisPoints).reduce((s, v) => s + v, 0);
        remainder = { unit: "percent", value: FULL_PERCENT_BP - sum };
        spec = { type, basisPoints };
        break;
      }
      case "exact": {
        const amounts = pick(exact, parseMoney);
        const sum = Object.values(amounts).reduce((s, v) => s + v, 0);
        if (amount !== null) remainder = { unit: "money", value: amount - sum };
        spec = { type, amounts };
        break;
      }
    }
    const withRemainder = remainder ? { remainder } : {};
    if (amount === null) return { spec, problem: "Enter the amount.", ...withRemainder };
    try {
      return { spec, allocation: computeSplit(amount, spec), ...withRemainder };
    } catch (e) {
      if (e instanceof SplitError) return { spec, problem: e.message, ...withRemainder };
      throw e;
    }
  }, [type, people, included, shares, percents, exact, amount]);

  const ready =
    description.trim().length > 0 && amount !== null && payerId !== "" && !!evaluated.allocation;

  function submit() {
    if (!ready || !evaluated.spec || amount === null) {
      setError(
        description.trim().length === 0
          ? "Add a short description."
          : (evaluated.problem ?? "Check the split."),
      );
      return;
    }
    setError(undefined);
    startTransition(async () => {
      const outcome = await send(
        {
          groupId,
          expenseId,
          expectedVersion: initial?.version ?? null,
          description,
          amount,
          payerId,
          spentOn,
          split: evaluated.spec!,
        },
        SAVE_WAIT_MS,
      );
      if (outcome.status === "rejected") {
        setError(outcome.error);
        return;
      }
      toast(
        outcome.status === "saved"
          ? { message: initial ? "Expense saved" : "Expense added", tone: "positive" }
          : { message: "Saved on this phone. It'll be sent when you're back online." },
      );
      onSaved?.(expenseId, outcome.status);
      onClose();
    });
  }

  const setField = (setter: typeof setShares, id: string) => (value: string) =>
    setter((previous) => ({ ...previous, [id]: value }));

  return (
    <Sheet open={open} onClose={onClose} title={initial ? "Edit expense" : "Add expense"}>
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Input
          label="Description"
          name="description"
          placeholder="Groceries, electricity bill…"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={100}
          autoComplete="off"
          required
        />
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <Input
            label="Amount"
            name="amount"
            inputMode="decimal"
            placeholder="0"
            prefix={label}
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
            name="spentOn"
            type="date"
            value={spentOn}
            max={localToday()}
            min="2000-01-01"
            onChange={(e) => setSpentOn(e.target.value || localToday())}
            required
          />
        </div>
        <Select label="Paid by" value={payerId} onChange={(e) => setPayerId(e.target.value)}>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.isMe ? `${p.displayName} (you)` : p.displayName}
              {p.hasLeft ? " (left)" : ""}
            </option>
          ))}
        </Select>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Split</legend>
          <div className="grid grid-cols-4 gap-1 rounded-control bg-surface-sunken p-1">
            {TYPES.map((t) => (
              <label
                key={t.value}
                className={cn(
                  "flex h-10 cursor-pointer items-center justify-center rounded-[calc(var(--radius-control)-4px)] text-sm font-medium",
                  "has-focus-visible:outline-2 has-focus-visible:outline-primary",
                  type === t.value ? "bg-surface text-ink shadow-card" : "text-muted",
                )}
              >
                <input
                  type="radio"
                  name="splitType"
                  value={t.value}
                  checked={type === t.value}
                  onChange={() => setType(t.value)}
                  className="sr-only"
                />
                {t.value === "percentages" ? (
                  <>
                    <span aria-hidden>%</span>
                    <span className="sr-only">Percentages</span>
                  </>
                ) : (
                  t.label
                )}
              </label>
            ))}
          </div>
        </fieldset>

        <ul className="divide-y divide-border rounded-card border border-border">
          {people.map((p) => {
            const share = evaluated.allocation?.[p.id];
            const name = p.isMe ? `${p.displayName} (you)` : p.displayName;
            return (
              <li key={p.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
                {type === "equal" ? (
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={included.has(p.id)}
                      onChange={(e) =>
                        setIncluded((previous) => {
                          const next = new Set(previous);
                          if (e.target.checked) next.add(p.id);
                          else next.delete(p.id);
                          return next;
                        })
                      }
                      className="size-5 accent-(--color-primary)"
                    />
                    <span className="truncate">{name}</span>
                  </label>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <MemberField
                      type={type}
                      name={name}
                      currencyLabel={label}
                      value={
                        (type === "shares" ? shares : type === "percentages" ? percents : exact)[
                          p.id
                        ] ?? ""
                      }
                      onChange={setField(
                        type === "shares"
                          ? setShares
                          : type === "percentages"
                            ? setPercents
                            : setExact,
                        p.id,
                      )}
                    />
                  </>
                )}
                {type !== "exact" && (
                  <span className="w-24 shrink-0 text-right text-sm">
                    {share !== undefined ? (
                      <Amount paisa={share} size="sm" tone="neutral" currency={currency} />
                    ) : (
                      <span className="text-muted">–</span>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>

        <RemainderLine remainder={evaluated.remainder} currency={currency} />

        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={pending}
          haptic
          aria-disabled={!ready || undefined}
        >
          {initial ? "Save changes" : "Add expense"}
        </Button>
      </form>
    </Sheet>
  );
}

function MemberField({
  type,
  name,
  value,
  onChange,
  currencyLabel,
}: {
  type: Exclude<SplitType, "equal">;
  name: string;
  value: string;
  onChange: (value: string) => void;
  currencyLabel: string;
}) {
  const label =
    type === "shares"
      ? `Shares for ${name}`
      : type === "percentages"
        ? `Percent for ${name}`
        : `Amount for ${name}`;
  return (
    <span className="flex h-10 w-28 shrink-0 items-center gap-1 rounded-control border border-border-strong bg-surface px-2.5 focus-within:outline-2 focus-within:outline-primary">
      {type === "exact" && <span className="text-sm text-muted">{currencyLabel}</span>}
      <input
        aria-label={label}
        inputMode={type === "shares" ? "numeric" : "decimal"}
        placeholder="0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-full w-full min-w-0 bg-transparent text-right font-mono text-base outline-none"
      />
      {type === "percentages" && <span className="text-sm text-muted">%</span>}
    </span>
  );
}

/** "Rs 120 left to assign", rolling as you type. Announced politely. */
function RemainderLine({
  remainder,
  currency,
}: {
  remainder: Remainder | undefined;
  currency: Currency;
}) {
  if (!remainder) return null;
  const { unit, value } = remainder;
  const done = value === 0;
  const over = value < 0;
  const magnitude = Math.abs(value);
  const text =
    unit === "money" ? formatMoney(magnitude, { code: currency }) : `${paisaToInput(magnitude)}%`;
  return (
    <p
      aria-live="polite"
      className={cn(
        "flex items-center justify-between rounded-control px-3 py-2.5 text-sm",
        done
          ? "bg-primary-soft text-primary"
          : over
            ? "bg-negative/10 text-negative"
            : "bg-surface-sunken",
      )}
    >
      {done ? (
        <span>Everything is assigned</span>
      ) : (
        <>
          <span>{over ? "Too much assigned" : "Left to assign"}</span>
          {unit === "money" ? (
            <Amount paisa={magnitude} size="sm" tone="neutral" currency={currency} />
          ) : (
            <span className="font-mono">{text}</span>
          )}
        </>
      )}
    </p>
  );
}
