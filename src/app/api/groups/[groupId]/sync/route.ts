import { connection, type NextRequest } from "next/server";
import { toAppError } from "@/db/errors";
import { withUser } from "@/db/with-user";
import { enforceRateLimit, isUuid } from "@/server/groups";
import { announceChange } from "@/server/realtime";
import { getSessionUser } from "@/server/session";
import { applyOp, readChanges, refusal } from "@/server/sync-store";
import {
  PULL_PAGE_SIZE,
  SYNC_HEADER,
  SYNC_PROTOCOL,
  type OpResult,
  type PushResponse,
} from "@/sync/protocol";
import { pushBodySchema } from "@/sync/schemas";

/**
 * Offline sync (ADR 0012).
 *
 * GET  ?after=N  the group's changes after seq N, one page at a time.
 * POST           a batch of changes the device queued, applied in order,
 *                each in its own transaction through the same checked
 *                database functions as before. Resending is harmless: every
 *                record id is an idempotency key.
 */

const noStore = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: noStore });

/** Pulls per user per hour: a nudge from each change, plus reconnects. */
const PULLS_PER_HOUR = 1200;
/** Ledger writes per user per hour, shared with every other ledger write. */
const WRITES_PER_HOUR = 300;

type Gate = { userId: string; groupId: string } | Response;

/** Protocol version, signed-in user, and a well-formed group id. */
async function gate(
  request: NextRequest,
  ctx: RouteContext<"/api/groups/[groupId]/sync">,
): Promise<Gate> {
  const version = request.headers.get(SYNC_HEADER);
  if (version === null) return json({ error: "bad request" }, 400);
  if (Number(version) !== SYNC_PROTOCOL) return json({ error: "update" }, 426);
  const user = await getSessionUser();
  if (!user) return json({ error: "signed out" }, 401);
  const { groupId } = await ctx.params;
  if (!isUuid(groupId)) return json({ error: "not found" }, 404);
  return { userId: user.id, groupId };
}

function limited(error: unknown): Response | undefined {
  if (toAppError(error)?.kind !== "rate_limited") return undefined;
  return json({ error: "rate limited" }, 429);
}

export async function GET(request: NextRequest, ctx: RouteContext<"/api/groups/[groupId]/sync">) {
  await connection();
  const gated = await gate(request, ctx);
  if (gated instanceof Response) return gated;
  const after = Number(request.nextUrl.searchParams.get("after") ?? "0");
  if (!Number.isSafeInteger(after) || after < 0) return json({ error: "bad request" }, 400);

  try {
    await enforceRateLimit(`sync:pull:${gated.userId}`, 3600, PULLS_PER_HOUR);
  } catch (error) {
    const response = limited(error);
    if (response) return response;
    throw error;
  }
  const page = await withUser(gated.userId, (tx) =>
    readChanges(tx, gated.userId, gated.groupId, after, PULL_PAGE_SIZE),
  );
  // Not a member and no such group look the same, by design (RLS).
  if (!page) return json({ error: "not found" }, 404);
  return json(page);
}

export async function POST(request: NextRequest, ctx: RouteContext<"/api/groups/[groupId]/sync">) {
  const gated = await gate(request, ctx);
  if (gated instanceof Response) return gated;
  const body = pushBodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return json({ error: "bad request" }, 400);

  const results: OpResult[] = [];
  let stopped: PushResponse["stopped"];
  for (const op of body.data.ops) {
    try {
      await enforceRateLimit(`ledger:write:${gated.userId}`, 3600, WRITES_PER_HOUR);
    } catch (error) {
      if (toAppError(error)?.kind !== "rate_limited") throw error;
      stopped = "rate_limited";
      break;
    }
    try {
      await withUser(gated.userId, (tx) => applyOp(tx, gated.groupId, op));
      results.push({ opId: op.opId, status: "ok" });
    } catch (error) {
      const refused = refusal(op.opId, error);
      // A real failure: the ops before it are committed; the device sends
      // the batch again, and those come back "ok" as retries.
      if (!refused) throw error;
      results.push(refused);
    }
  }

  // One nudge for the whole batch, not one per change.
  if (results.some((r) => r.status === "ok")) {
    announceChange(gated.groupId, "ledger", gated.userId);
  }
  const response: PushResponse = { v: SYNC_PROTOCOL, results, ...(stopped ? { stopped } : {}) };
  return json(response);
}
