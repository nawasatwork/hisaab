import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "./client";

export type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Run fn in a transaction as `userId`, the ONLY way domain code touches data.
 *
 * `set_config(..., true)` makes app.user_id transaction-local: it disappears
 * at COMMIT/ROLLBACK, so a pooled connection handed to the next request
 * carries no identity (proved in tests/integration/rls.test.ts). RLS policies
 * and the app.* functions read it through app.current_user_id().
 *
 * Pass null for a signed-out caller (e.g. the invite preview): policies then
 * return no rows and write functions refuse with HA401.
 */
export async function withUser<T>(userId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    if (userId) await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}
