import "server-only";
import { sql } from "drizzle-orm";
import { after } from "next/server";
import { withUser } from "@/db/with-user";
import { serverEnv } from "@/env";
import type { ChangeKind, PublishBody } from "@/lib/realtime/protocol";
import { nowSeconds, PUBLISH_TTL_SECONDS, signPass } from "@/lib/realtime/token";

/**
 * Announce that a group changed (ADR 0011), after the response is sent.
 *
 * Best effort by design: `after` isn't retried, and the call has a short
 * timeout. A lost announcement only delays an update: browsers re-read the
 * group after reconnecting and when the tab comes back while disconnected.
 * Nothing about correctness depends on it, so failures are logged, not thrown.
 */
export function announceChange(groupId: string, kind: ChangeKind, userId: string): void {
  const realtime = serverEnv().realtime;
  if (!realtime) return;
  after(async () => {
    try {
      // For the ledger, the seq lets browsers skip what they already show.
      // Read after the write committed, so it's at least the write's own seq.
      const seq = kind === "ledger" ? await latestSeq(userId, groupId) : 0;
      const body: PublishBody = { kind, seq };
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
      if (!response.ok) console.warn(`realtime publish answered ${response.status}`);
    } catch (error) {
      console.warn("realtime publish failed", error);
    }
  });
}

async function latestSeq(userId: string, groupId: string): Promise<number> {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.execute<{ seq: string }>(
      sql`select coalesce(max(seq), 0) as seq from ledger_events where group_id = ${groupId}`,
    );
    return Number(rows[0]?.seq ?? 0);
  });
}
