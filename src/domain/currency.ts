/**
 * Currencies a group may use (ADR 0009: one per group, PKR by default).
 * Every one has 2-decimal minor units, so "paisa" means 1/100 of the unit
 * for all of them and the split maths needs no per-currency cases.
 *
 * Single source for the app; drizzle/0006_*.sql repeats the list in SQL
 * (internal.require_currency), and the groups_currency_valid check is
 * generated from this array.
 */
export const CURRENCIES = ["PKR", "USD", "EUR", "GBP", "AED", "SAR", "CAD", "AUD"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "PKR";

/** Short label shown before an amount. */
export const CURRENCY_LABELS: Record<Currency, string> = {
  PKR: "Rs",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AED: "AED",
  SAR: "SAR",
  CAD: "CA$",
  AUD: "A$",
};

/** Full name for pickers. */
export const CURRENCY_NAMES: Record<Currency, string> = {
  PKR: "Pakistani rupee",
  USD: "US dollar",
  EUR: "Euro",
  GBP: "British pound",
  AED: "UAE dirham",
  SAR: "Saudi riyal",
  CAD: "Canadian dollar",
  AUD: "Australian dollar",
};

export function isCurrency(value: unknown): value is Currency {
  return typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);
}
