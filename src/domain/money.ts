/**
 * Money display. Amounts are always integer paisa (1 rupee = 100 paisa).
 * Never floats: formatting splits the integer with integer arithmetic.
 */

import { CURRENCY_LABELS, DEFAULT_CURRENCY, type Currency } from "./currency";

export type Numerals = "latn" | "arabext";

export type FormatOptions = {
  /** "latn" = 1,234 · "arabext" = ۱٬۲۳۴ (Urdu / Eastern Arabic-Indic). */
  numerals?: Numerals;
  /** Show paisa only when non-zero ("auto", the default), always, or never. */
  paisa?: "auto" | "always" | "never";
  /** Prefix "+" for positive amounts (negatives always get a minus sign). */
  signed?: boolean;
  /** Include the currency label ("Rs", "$", …). */
  currency?: boolean;
  /** Which currency's label to show. Default PKR ("Rs"). */
  code?: Currency;
};

export type MoneyParts = {
  sign: "" | "+" | "−";
  currency: string;
  rupees: string;
  paisa: string; // "" or ".50"
};

const MINUS = "\u2212"; // a true minus sign, not a hyphen

function assertPaisa(paisa: number): void {
  if (!Number.isSafeInteger(paisa)) {
    throw new TypeError(`Money must be a safe integer number of paisa, got ${paisa}`);
  }
}

const groupers = new Map<Numerals, Intl.NumberFormat>();
function grouper(numerals: Numerals): Intl.NumberFormat {
  let f = groupers.get(numerals);
  if (!f) {
    // en-PK groups in thousands (1,250,000), as Pakistani banks and apps do.
    f = new Intl.NumberFormat(numerals === "arabext" ? "ur-PK" : "en-PK", {
      numberingSystem: numerals,
      maximumFractionDigits: 0,
      useGrouping: true,
    });
    groupers.set(numerals, f);
  }
  return f;
}

/** Split an amount into display parts. Useful when parts are styled differently. */
export function moneyParts(paisa: number, options: FormatOptions = {}): MoneyParts {
  assertPaisa(paisa);
  const {
    numerals = "latn",
    paisa: paisaMode = "auto",
    signed = false,
    currency = true,
    code = DEFAULT_CURRENCY,
  } = options;

  const negative = paisa < 0;
  const abs = Math.abs(paisa);
  const whole = Math.trunc(abs / 100);
  const fraction = abs % 100;

  const f = grouper(numerals);
  const showPaisa = paisaMode === "always" || (paisaMode === "auto" && fraction !== 0);
  const fractionDigits = f.format(fraction).padStart(2, f.format(0));
  const decimal = numerals === "arabext" ? "٫" : ".";

  return {
    sign: negative ? MINUS : signed && abs > 0 ? "+" : "",
    currency: currency ? CURRENCY_LABELS[code] : "",
    rupees: f.format(whole),
    paisa: showPaisa ? `${decimal}${fractionDigits}` : "",
  };
}

/** "Rs 1,250", "Rs 1,250.50", "−Rs 300", "+Rs 2,600". */
export function formatMoney(paisa: number, options: FormatOptions = {}): string {
  return joinMoneyParts(moneyParts(paisa, options));
}

/** The parts from moneyParts as one string, as formatMoney gives it (for callers that already have the parts). */
export function joinMoneyParts(p: MoneyParts): string {
  const amount = `${p.rupees}${p.paisa}`;
  return p.currency ? `${p.sign}${p.currency} ${amount}` : `${p.sign}${amount}`;
}

/**
 * Parse what someone typed into paisa, with string arithmetic only:
 * "1,250" → 125000, "99.5" → 9950, "Rs 0.05" → 5. Accepts Urdu digits and
 * the Arabic decimal separator. Returns null for anything that isn't a
 * positive amount with at most 2 decimals (no rounding of "1.005").
 */
export function parseMoney(input: string): number | null {
  const normalized = input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫]/g, ".")
    .replace(/[,٬\s]/g, "")
    .replace(/^(rs|pkr|\$|€|£|aed|sar|ca\$|a\$)/i, "");
  const match = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(normalized);
  if (!match) return null;
  const whole = match[1]!;
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const paisa = Number(whole) * 100 + Number(fraction);
  return Number.isSafeInteger(paisa) && paisa > 0 ? paisa : null;
}

/** Paisa back to an editable string: 125050 → "1250.50", 125000 → "1250". */
export function paisaToInput(paisa: number): string {
  assertPaisa(paisa);
  const whole = Math.trunc(paisa / 100);
  const fraction = paisa % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}
