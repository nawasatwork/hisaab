import "server-only";
import { sql } from "drizzle-orm";
import { after } from "next/server";
import { withUser } from "@/db/with-user";
import { serverEnv } from "@/env";
import type { ChangeKind, PublishBody } from "@/lib/realtime/protocol";
import { nowSeconds, PUBLISH_TTL_SECONDS, signPass } from "@/lib/realtime/token";
import { log } from "./log";

/**
 * Announce that a group changed (ADR 0011), after the response is sent.
 *
 * Best effort by design: `after` isn't retried, and the call has a short
 * timeout. A lost announcement only delays an update: browsers re-read the
 * group after reconnecting and when the tab comes back while disconnected.
 * Nothing about correctness depends on it, so failures are logged, not thrown.
 */
export function announceChange(groupId: string, kind: ChangeKind, userId: string): void {
  if (!serverEnv().realtime) return;
  after(async () => {
    try {
      // For the ledger, the seq lets browsers skip what they already show.
      // Read after the write committed, so it's at least the write's own seq.
      const seq = kind === "ledger" ? await latestSeq(userId, groupId) : 0;
      const status = await publish(groupId, { kind, seq });
      if (status !== 204) log.warn("realtime.publish.refused", { groupId, kind, status });
    } catch (error) {
      log.warn("realtime.publish.failed", { groupId, kind }, error);
    }
  });
}

/** POST a signed announcement to the service; its HTTP status. Throws if unreachable. */
async function publish(groupId: string, body: PublishBody): Promise<number> {
  const realtime = serverEnv().realtime;
  if (!realtime) throw new Error("realtime is not configured");
  const pass = await signPass(realtime.secret, {
    p: "publish",
    g: groupId,
    exp: nowSeconds() + PUBLISH_TTL_SECONDS,
  });
  const response = await fetch(`${realtime.url}/publish`, {
    method: "POST",
    headers: { Authorization: `Bearer ${pass}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3_000),
  });
  return response.status;
}

/** Not a real group: a room nobody can join, used only by the health check. */
const PROBE_GROUP = "health-probe";

export type RealtimeCheck =
  | "off" // not configured on this deployment
  | "ok" // reachable, and the service accepted our signature
  | "secret-mismatch" // reachable, but it refused our signature
  | "service-not-configured" // reachable, but it has no secret
  | "unreachable"; // REALTIME_URL doesn't answer

/**
 * Can this deployment talk to the real-time service, with a matching secret?
 * Answers in one word and never reveals the URL or the secret. It costs one
 * request to an empty room.
 */
export async function checkRealtime(): Promise<RealtimeCheck> {
  if (!serverEnv().realtime) return "off";
  try {
    const status = await publish(PROBE_GROUP, { kind: "members", seq: 0 });
    if (status === 204) return "ok";
    if (status === 401) return "secret-mismatch";
    if (status === 503) return "service-not-configured";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

async function latestSeq(userId: string, groupId: string): Promise<number> {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.execute<{ seq: string }>(
      sql`select coalesce(max(seq), 0) as seq from ledger_events where group_id = ${groupId}`,
    );
    return Number(rows[0]?.seq ?? 0);
  });
}
