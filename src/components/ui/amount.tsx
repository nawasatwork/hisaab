import type { Currency } from "@/domain/currency";
import { joinMoneyParts, moneyParts, type Numerals } from "@/domain/money";
import { cn } from "@/lib/cn";

export type AmountProps = {
  paisa: number;
  size?: "sm" | "md" | "lg";
  /** "auto" colours by sign: positive = owed to you, negative = you owe. */
  tone?: "auto" | "neutral" | "positive" | "negative";
  signed?: boolean;
  numerals?: Numerals;
  /** The group's currency. Default PKR. */
  currency?: Currency | undefined;
  /** Roll digits to the new value when it changes. Default true. */
  roll?: boolean;
  /**
   * Announce changes to screen readers (aria-live="polite"). Use for balances
   * that change while the user is looking, not for every row in a list.
   */
  announce?: boolean;
  className?: string;
};

const sizes = {
  sm: "text-amount-sm",
  md: "text-amount-md",
  lg: "text-amount-lg",
} as const;

const currencySizes = { sm: "text-[0.8em]", md: "text-[0.55em]", lg: "text-[0.4em]" } as const;

/**
 * The one way Hisaab shows money. Integer paisa in, mono digits out.
 *
 * Rolling digits: each digit is a vertical strip 0–9 shifted with a CSS
 * transform, so a changed balance visibly rolls to its new value on the
 * compositor (transform only, no layout). Calm motion: digits change in place.
 * Screen readers get the plain formatted string, never the strips.
 */
export function Amount({
  paisa,
  size = "md",
  tone = "auto",
  signed = false,
  numerals = "latn",
  currency,
  roll = true,
  announce = false,
  className,
}: AmountProps) {
  const code = currency ? { code: currency } : {};
  const parts = moneyParts(paisa, { signed, numerals, ...code });
  const resolvedTone =
    tone === "auto" ? (paisa > 0 ? "positive" : paisa < 0 ? "negative" : "neutral") : tone;
  const label = joinMoneyParts(parts);
  const digits = `${parts.rupees}${parts.paisa}`;
  // Key columns from the right so the ones digit stays the ones digit when
  // the number grows from 999 to 1,000.
  const chars = [...digits].map((char, i, all) => ({ char, key: all.length - i }));

  return (
    <span
      aria-live={announce ? "polite" : undefined}
      aria-atomic={announce ? true : undefined}
      className={cn(
        "inline-flex items-baseline gap-[0.25em] font-mono tabular-nums",
        sizes[size],
        resolvedTone === "positive" && "text-positive",
        resolvedTone === "negative" && "text-negative",
        className,
      )}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden className="inline-flex items-baseline gap-[0.25em]">
        {(parts.sign || parts.currency) && (
          <span className={cn("font-sans text-muted", currencySizes[size])}>
            {parts.sign}
            {parts.currency}
          </span>
        )}
        <span className={cn("inline-flex", numerals === "arabext" && "font-urdu")}>
          {roll
            ? chars.map(({ char, key }) => {
                const value = digitValue(char);
                return value === null ? (
                  <span key={key}>{char}</span>
                ) : (
                  <DigitColumn key={key} value={value} numerals={numerals} />
                );
              })
            : // Still amounts (list rows) are one piece of text: a long list
              // of them stays small on a slow phone (ADR 0013).
              digits}
        </span>
      </span>
    </span>
  );
}

const LATN = "0123456789";
const ARABEXT = "۰۱۲۳۴۵۶۷۸۹";

function digitValue(char: string): number | null {
  const latin = LATN.indexOf(char);
  if (latin !== -1) return latin;
  const urdu = ARABEXT.indexOf(char);
  return urdu === -1 ? null : urdu;
}

function DigitColumn({ value, numerals }: { value: number; numerals: Numerals }) {
  const glyphs = numerals === "arabext" ? ARABEXT : LATN;
  return (
    <span className="relative inline-block h-[1lh] overflow-hidden">
      {/* Invisible copy keeps the column exactly one glyph wide. */}
      <span className="invisible">{glyphs[value]}</span>
      <span
        className="absolute inset-x-0 top-0 flex flex-col transition-transform duration-(--duration-slow) ease-(--ease-glide) reduced:transition-none"
        style={{ transform: `translateY(${-value * 10}%)` }}
      >
        {[...glyphs].map((g) => (
          <span key={g} className="h-[1lh]">
            {g}
          </span>
        ))}
      </span>
    </span>
  );
}
