"use server";

import { sql } from "drizzle-orm";
import { withUser } from "@/db/with-user";
import { serverEnv } from "@/env";
import { CONNECT_TTL_SECONDS, nowSeconds, signPass } from "@/lib/realtime/token";
import { enforceRateLimit, isUuid } from "./groups";
import { getSessionUser } from "./session";

/** Where to open the socket, the pass to open it with, and when the pass expires (ms). */
export type LiveTicket = { url: string; pass: string; expiresAt: number };

/** Passes per user per hour: a tab renews every 4 minutes, plus reconnects. */
const TICKETS_PER_HOUR = 120;

/**
 * A short-lived pass to hear about one group (ADR 0011). null means "don't
 * connect": live updates are off on this deployment, you're signed out, or
 * you're not an active member of the group. Rate limited, so a bug can't
 * turn it into a loop against the database.
 */
export async function liveTicket(groupId: string): Promise<LiveTicket | null> {
  const realtime = serverEnv().realtime;
  if (!realtime || !isUuid(groupId)) return null;
  const user = await getSessionUser();
  if (!user) return null;
  await enforceRateLimit(`live:ticket:${user.id}`, 3600, TICKETS_PER_HOUR);

  const member = await withUser(user.id, async (tx) => {
    const { rows } = await tx.execute<{ id: string; display_name: string }>(sql`
      select id, display_name from group_members
      where group_id = ${groupId} and user_id = ${user.id} and left_at is null`);
    return rows[0];
  });
  if (!member) return null;

  const exp = nowSeconds() + CONNECT_TTL_SECONDS;
  const pass = await signPass(realtime.secret, {
    p: "connect",
    g: groupId,
    m: member.id,
    n: member.display_name,
    exp,
  });
  return { url: `${realtime.url.replace(/^http/, "ws")}/connect`, pass, expiresAt: exp * 1000 };
}
