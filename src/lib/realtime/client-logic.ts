import type { PresenceMember, ServerMessage } from "./protocol";

/**
 * The decisions a live group screen makes, as pure functions (ADR 0011).
 * The hook in the group screen only wires these to a socket and a timer.
 */

/** First retry after about 1 s, doubling, never more than 30 s apart. */
export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

/**
 * How long to wait before reconnect attempt `attempt` (0-based): exponential
 * backoff with "equal jitter", between half and all of the step. The jitter
 * keeps a whole group's phones from reconnecting in the same instant after
 * the service restarts.
 */
export function reconnectDelay(attempt: number, random: number): number {
  const step = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(attempt, 10));
  return Math.round(step / 2 + (step / 2) * Math.min(Math.max(random, 0), 1));
}

/**
 * Consecutive failed connection attempts before giving up until the tab or
 * the network comes back. With the backoff above that's about 2 minutes of
 * trying; after that a broken service costs nothing.
 */
export const MAX_FAILED_ATTEMPTS = 8;

/** Keep using a pass that has more than this left; fetch a new one otherwise. */
export const PASS_MARGIN_MS = 60_000;

/**
 * Can this pass still be used to connect? Reusing it across retries means a
 * failing connection doesn't ask the app (and its database) for a new pass
 * on every attempt.
 */
export function passUsable(expiresAt: number, now: number): boolean {
  return expiresAt - now > PASS_MARGIN_MS;
}

/**
 * Should a "changed" message trigger a refresh of what's on screen?
 *
 * - ledger: only if its seq is newer than the seq the screen was rendered
 *   from. That makes a duplicated, late or out-of-order message a no-op,
 *   and skips your own change (your screen already shows it).
 * - members: people and invites have no seq, and they change rarely; refresh.
 *
 * Refreshing replaces the screen with the server's current state, so
 * nothing is ever applied twice: there's nothing to apply, only to re-read.
 */
export function shouldRefresh(
  message: Extract<ServerMessage, { type: "changed" }>,
  renderedSeq: number,
): boolean {
  return message.kind === "members" || message.seq > renderedSeq;
}

/** The other people who have the group open: you and duplicates removed. */
export function othersViewing(members: readonly PresenceMember[], meId: string): PresenceMember[] {
  const seen = new Set<string>([meId]);
  const result: PresenceMember[] = [];
  for (const m of members) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    result.push(m);
  }
  return result;
}

/** "Bilal is viewing", "Bilal and Zara are viewing", "Bilal, Zara and 2 others are viewing". */
export function describeViewing(names: readonly string[]): string {
  const [a, b] = names;
  if (a === undefined) return "";
  if (b === undefined) return `${a} is viewing`;
  if (names.length === 2) return `${a} and ${b} are viewing`;
  const rest = names.length - 2;
  return `${a}, ${b} and ${rest} ${rest === 1 ? "other" : "others"} are viewing`;
}
