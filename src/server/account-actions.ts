"use server";

import { sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { withUser } from "@/db/with-user";
import { DELETE_CONFIRMATION } from "@/lib/account";
import { getSessionUser } from "./session";
import { log } from "./log";

/**
 * Deletes the signed-in person's account (ADR 0014, decision 1). The
 * database function does the work in one transaction (drizzle/0012). The
 * session goes with the account; the cookies are cleared here, and the
 * browser then wipes its copy (src/app/account/delete-account.tsx).
 */
export async function deleteAccount(
  confirmation: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "You're signed out already." };
  if (confirmation.trim().toLowerCase() !== DELETE_CONFIRMATION) {
    return { ok: false, error: `Type "${DELETE_CONFIRMATION}" to confirm.` };
  }
  await withUser(user.id, (tx) => tx.execute(sql`select app.delete_my_account()`));
  log.info("account.deleted", { userId: user.id });

  const jar = await cookies();
  for (const c of jar.getAll()) {
    if (/^(__Secure-)?hisaab\./.test(c.name)) jar.delete(c.name);
  }
  return { ok: true };
}
