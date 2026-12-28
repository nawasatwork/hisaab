import "server-only";
import { sql } from "drizzle-orm";
import { withUser } from "@/db/with-user";
import type { Currency } from "@/domain/currency";

/** Your balance in each group you're in, for the account page (ADR 0014). */
export type GroupStanding = { id: string; name: string; currency: Currency; balance: number };

export async function myStanding(userId: string): Promise<GroupStanding[]> {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.execute<{
      id: string;
      name: string;
      currency: Currency;
      balance: string | null;
    }>(sql`
      select g.id, g.name, g.currency,
             (select b.balance from app.group_balances(g.id) b where b.member_id = m.id) as balance
      from groups g
      join group_members m on m.group_id = g.id
      where m.user_id = app.current_user_id() and m.left_at is null
      order by g.created_at`);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      currency: r.currency,
      balance: Number(r.balance ?? 0),
    }));
  });
}
