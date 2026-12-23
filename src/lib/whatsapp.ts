/**
 * "Remind on WhatsApp" (ADR 0010): a plain wa.me link with a ready-made
 * message. WhatsApp opens, the person picks the contact and presses send.
 * No API, no phone numbers, nothing sent automatically.
 */
export function whatsappReminderUrl(input: {
  debtorName: string;
  amount: string;
  groupName: string;
  groupUrl: string;
}): string {
  const text =
    `Hi ${input.debtorName}! A quick reminder from Hisaab: you owe me ${input.amount} ` +
    `in "${input.groupName}". The details are here: ${input.groupUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
