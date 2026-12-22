/**
 * Sample data shared by the three design-direction pages (M1 Phase A).
 * Same content in every direction, so the comparison is about design, not data.
 * Temporary: removed once a direction is chosen.
 */

export type Share = { kind: "lent" | "borrowed"; paisa: number };

export type SampleExpense = {
  id: string;
  title: string;
  icon: "cart" | "bolt" | "cup" | "wifi";
  payer: string;
  when: string;
  totalPaisa: number;
  yourShare: Share;
};

export const sample = {
  group: "Flat 4B",
  place: "Gulberg, Lahore",
  you: "Ayesha",
  members: [
    { name: "Ayesha", initial: "A" },
    { name: "Bilal", initial: "B" },
    { name: "Sana", initial: "S" },
    { name: "Hamza", initial: "H" },
  ],
  owedToYouPaisa: 418_000,
  balances: [
    { name: "Bilal", paisa: 260_000, note: "owes you" },
    { name: "Sana", paisa: 158_000, note: "owes you" },
    { name: "Hamza", paisa: 0, note: "settled up" },
  ],
  expenses: [
    {
      id: "e1",
      title: "Groceries",
      icon: "cart",
      payer: "You",
      when: "Today",
      totalPaisa: 845_000,
      yourShare: { kind: "lent", paisa: 633_800 },
    },
    {
      id: "e2",
      title: "Electricity bill",
      icon: "bolt",
      payer: "Hamza",
      when: "Yesterday",
      totalPaisa: 1_230_000,
      yourShare: { kind: "borrowed", paisa: 307_500 },
    },
    {
      id: "e3",
      title: "Chai & paratha",
      icon: "cup",
      payer: "Bilal",
      when: "Mon",
      totalPaisa: 96_000,
      yourShare: { kind: "borrowed", paisa: 24_000 },
    },
    {
      id: "e4",
      title: "Internet",
      icon: "wifi",
      payer: "You",
      when: "18 Dec",
      totalPaisa: 350_000,
      yourShare: { kind: "lent", paisa: 262_500 },
    },
  ] satisfies SampleExpense[],
  settledGroup: { name: "Hunza trip", note: "All settled" },
};

const rupees = new Intl.NumberFormat("en-PK", { maximumFractionDigits: 0 });

/** "Rs 8,450". Sample-only formatter; the real money module arrives with the Amount component. */
export function rs(paisa: number): string {
  return `Rs ${rupees.format(Math.trunc(paisa / 100))}`;
}

/** Digits only, for directions that set the currency label separately. */
export function digits(paisa: number): string {
  return rupees.format(Math.trunc(paisa / 100));
}

/** Eastern Arabic-Indic numerals (۴٬۱۸۰), as used in Urdu. */
export function urduDigits(paisa: number): string {
  return new Intl.NumberFormat("ur-PK", {
    numberingSystem: "arabext",
    maximumFractionDigits: 0,
  }).format(Math.trunc(paisa / 100));
}
