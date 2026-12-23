import "server-only";
import { redirect } from "next/navigation";
import { toAppError, type AppErrorKind } from "@/db/errors";
import { SplitError } from "@/domain/splits";
import { enforceRateLimit } from "./groups";
import { getSessionUser } from "./session";

/** Ledger writes per user per hour: generous for a person, low enough to stop a runaway script. */
const WRITES_PER_HOUR = 300;

/**
 * The common frame for every ledger write: a signed-in user, a shared rate
 * limit, and intentional refusals (database HA* codes, invalid splits)
 * turned into a message. Anything else is a real failure and is rethrown.
 */
export async function guarded<T>(
  fn: (userId: string) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: string; kind?: AppErrorKind }> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  try {
    await enforceRateLimit(`ledger:write:${user.id}`, 3600, WRITES_PER_HOUR);
    return { ok: true, value: await fn(user.id) };
  } catch (error) {
    if (error instanceof SplitError) return { ok: false, error: error.message };
    const known = toAppError(error);
    if (known) return { ok: false, error: known.message, kind: known.kind };
    throw error;
  }
}
