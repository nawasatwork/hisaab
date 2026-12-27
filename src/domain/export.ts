import type { Currency } from "./currency";
import type { ExpenseRecord, PaymentRecord, SyncMember } from "@/sync/protocol";

/**
 * Your data, to take elsewhere (ADR 0014): everything as JSON, and each
 * group's expenses and payments as CSV for a spreadsheet. Pure, so the
 * format is tested without a database.
 *
 * Amounts are integer paisa (exact) plus a decimal string for people.
 */

export type GroupData = {
  id: string;
  name: string;
  currency: Currency;
  members: SyncMember[];
  expenses: ExpenseRecord[];
  payments: PaymentRecord[];
};

export const EXPORT_FORMAT = "hisaab-export-v1";

/** 150050 → "1500.50". */
export function decimal(paisa: number): string {
  const sign = paisa < 0 ? "-" : "";
  const abs = Math.abs(paisa);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

function nameOf(members: SyncMember[]) {
  const names = new Map(members.map((m) => [m.id, m.displayName]));
  return (id: string) => names.get(id) ?? "Unknown";
}

export function exportJson(
  account: { name: string; email: string },
  groups: GroupData[],
  exportedAt: Date,
) {
  return {
    format: EXPORT_FORMAT,
    exportedAt: exportedAt.toISOString(),
    account,
    groups: groups.map((g) => {
      const name = nameOf(g.members);
      return {
        id: g.id,
        name: g.name,
        currency: g.currency,
        members: g.members.map((m) => ({
          id: m.id,
          name: m.displayName,
          you: m.isMe,
          hasAccount: !m.isGhost,
          left: m.hasLeft,
        })),
        expenses: g.expenses.map((e) => ({
          id: e.id,
          version: e.version,
          deleted: e.deleted,
          date: e.spentOn,
          description: e.description,
          amountPaisa: e.amount,
          amount: decimal(e.amount),
          paidBy: name(e.payerId),
          paidById: e.payerId,
          splitType: e.splitType,
          shares: e.splits.map((s) => ({
            member: name(s.memberId),
            memberId: s.memberId,
            amountPaisa: s.amount,
            amount: decimal(s.amount),
          })),
        })),
        payments: g.payments.map((p) => ({
          id: p.id,
          version: p.version,
          deleted: p.deleted,
          date: p.settledOn,
          from: name(p.fromId),
          fromId: p.fromId,
          to: name(p.toId),
          toId: p.toId,
          amountPaisa: p.amount,
          amount: decimal(p.amount),
          method: p.method,
          note: p.note,
        })),
      };
    }),
  };
}

/**
 * One CSV cell. Quoted when needed, and a leading = + - @ (or tab/CR) is
 * defused with an apostrophe, so a description like `=HYPERLINK(...)` is
 * shown as text in a spreadsheet instead of running as a formula.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const CSV_HEADER = [
  "date",
  "type",
  "description",
  "amount",
  "currency",
  "paid_by",
  "paid_to",
  "your_share",
] as const;

/** Expenses and payments in date order, deleted ones left out. */
export function groupCsv(g: GroupData): string {
  const name = nameOf(g.members);
  const me = g.members.find((m) => m.isMe)?.id;
  type Row = { date: string; created: string; cells: (string | number | null)[] };
  const rows: Row[] = [];
  for (const e of g.expenses) {
    if (e.deleted) continue;
    const mine = e.splits.find((s) => s.memberId === me)?.amount;
    rows.push({
      date: e.spentOn,
      created: e.createdAt,
      cells: [
        e.spentOn,
        "expense",
        e.description,
        decimal(e.amount),
        g.currency,
        name(e.payerId),
        null,
        mine === undefined ? null : decimal(mine),
      ],
    });
  }
  for (const p of g.payments) {
    if (p.deleted) continue;
    rows.push({
      date: p.settledOn,
      created: p.createdAt,
      cells: [
        p.settledOn,
        "payment",
        p.note ?? "",
        decimal(p.amount),
        g.currency,
        name(p.fromId),
        name(p.toId),
        null,
      ],
    });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.created.localeCompare(b.created));
  // CRLF line ends and a BOM: what spreadsheet apps (Excel included) expect for UTF-8 names.
  return `\uFEFF${[CSV_HEADER as readonly string[], ...rows.map((r) => r.cells)]
    .map((cells) => cells.map(csvCell).join(","))
    .join("\r\n")}\r\n`;
}

/** A safe file name: "Flat 4B" → "hisaab-flat-4b.csv". */
export function csvFileName(groupName: string): string {
  const slug = groupName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `hisaab-${slug || "group"}.csv`;
}
