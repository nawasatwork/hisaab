/**
 * Money display. Amounts are always integer paisa (1 rupee = 100 paisa).
 * Never floats: formatting splits the integer with integer arithmetic.
 */

export type Numerals = "latn" | "arabext";

export type FormatOptions = {
  /** "latn" = 1,234 · "arabext" = ۱٬۲۳۴ (Urdu / Eastern Arabic-Indic). */
  numerals?: Numerals;
  /** Show paisa only when non-zero ("auto", the default), always, or never. */
  paisa?: "auto" | "always" | "never";
  /** Prefix "+" for positive amounts (negatives always get a minus sign). */
  signed?: boolean;
  /** Include the "Rs" label. */
  currency?: boolean;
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
  const { numerals = "latn", paisa: paisaMode = "auto", signed = false, currency = true } = options;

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
    currency: currency ? "Rs" : "",
    rupees: f.format(whole),
    paisa: showPaisa ? `${decimal}${fractionDigits}` : "",
  };
}

/** "Rs 1,250", "Rs 1,250.50", "−Rs 300", "+Rs 2,600". */
export function formatMoney(paisa: number, options: FormatOptions = {}): string {
  const p = moneyParts(paisa, options);
  const amount = `${p.rupees}${p.paisa}`;
  return p.currency ? `${p.sign}${p.currency} ${amount}` : `${p.sign}${amount}`;
}
