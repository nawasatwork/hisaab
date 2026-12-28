import "server-only";
import { sql } from "drizzle-orm";
import { withUser } from "@/db/with-user";
import type { GroupData } from "@/domain/export";
import type { Currency } from "@/domain/currency";
import type { ExpenseRecord, PaymentRecord } from "@/sync/protocol";
import { readChanges, type Exec } from "./sync-store";

/**
 * Reads your groups for an export (ADR 0014) as you, through RLS: exactly
 * what you can see in the app, nothing more.
 */

const PAGE = 500;

/** Every record in the group, latest version of each, by paging the ledger from the start. */
async function collectGroup(
  tx: Exec,
  userId: string,
  group: { id: string; name: string },
): Promise<GroupData | null> {
  const expenses = new Map<string, ExpenseRecord>();
  const payments = new Map<string, PaymentRecord>();
  let after = 0;
  let currency: Currency | undefined;
  let members: GroupData["members"] = [];
  for (;;) {
    const page = await readChanges(tx, userId, group.id, after, PAGE);
    if (!page) return null;
    currency = page.currency;
    members = page.members;
    for (const e of page.expenses) {
      if ((expenses.get(e.id)?.version ?? 0) < e.version) expenses.set(e.id, e);
    }
    for (const p of page.payments) {
      if ((payments.get(p.id)?.version ?? 0) < p.version) payments.set(p.id, p);
    }
    if (!page.more) break;
    after = page.seq;
  }
  return {
    id: group.id,
    name: group.name,
    currency,
    members,
    expenses: [...expenses.values()],
    payments: [...payments.values()],
  };
}

/** Groups you're in now, with everything in them. */
export async function collectMyGroups(userId: string, onlyGroupId?: string): Promise<GroupData[]> {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.execute<{ id: string; name: string }>(sql`
      select g.id, g.name from groups g
      join group_members m on m.group_id = g.id
      where m.user_id = app.current_user_id() and m.left_at is null
        and (${onlyGroupId ?? null}::uuid is null or g.id = ${onlyGroupId ?? null}::uuid)
      order by g.created_at`);
    const groups: GroupData[] = [];
    for (const g of rows) {
      const data = await collectGroup(tx, userId, g);
      if (data) groups.push(data);
    }
    return groups;
  });
}
