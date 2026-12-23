/** How a payment was made (ADR 0010). Optional, for the record only: Hisaab never moves money. */
export const PAYMENT_METHODS = ["cash", "bank", "jazzcash", "easypaisa", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  bank: "Bank transfer",
  jazzcash: "JazzCash",
  easypaisa: "Easypaisa",
  other: "Other",
};
