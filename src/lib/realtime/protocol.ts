/**
 * What travels over a group's socket (ADR 0011). Never ledger data: only
 * "something changed, the latest seq is N" and who has the group open.
 * Shared by the app and the real-time service.
 */

/** ledger: an expense or payment (seq moved). members: people or invites. */
export type ChangeKind = "ledger" | "members";

export type PresenceMember = { id: string; name: string };

export type ServerMessage =
  | { type: "changed"; kind: ChangeKind; seq: number }
  | { type: "presence"; members: PresenceMember[] };

/** The only thing a browser sends, besides pings: a fresh pass. */
export type ClientMessage = { type: "renew"; pass: string };

/** What the app POSTs to announce a change. */
export type PublishBody = { kind: ChangeKind; seq: number };

/** Answered by the service without waking the room (keeps idle sockets free). */
export const PING = "ping";
export const PONG = "pong";

/** Close codes the browser acts on. */
export const CLOSE_PASS_EXPIRED = 4001;
export const CLOSE_PASS_INVALID = 4003;

const isSeq = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isKind = (v: unknown): v is ChangeKind => v === "ledger" || v === "members";

function parseJson(data: unknown): Record<string, unknown> | null {
  if (typeof data !== "string" || data.length > 16_384) return null;
  try {
    const value: unknown = JSON.parse(data);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseServerMessage(data: unknown): ServerMessage | null {
  const m = parseJson(data);
  if (m?.type === "changed" && isKind(m.kind) && isSeq(m.seq)) {
    return { type: "changed", kind: m.kind, seq: m.seq };
  }
  if (m?.type === "presence" && Array.isArray(m.members)) {
    const members = m.members.filter(
      (p): p is PresenceMember => !!p && typeof p.id === "string" && typeof p.name === "string",
    );
    return { type: "presence", members };
  }
  return null;
}

export function parseClientMessage(data: unknown): ClientMessage | null {
  const m = parseJson(data);
  return m?.type === "renew" && typeof m.pass === "string" ? { type: "renew", pass: m.pass } : null;
}

export function parsePublishBody(value: unknown): PublishBody | null {
  if (!value || typeof value !== "object") return null;
  const b = value as Record<string, unknown>;
  return isKind(b.kind) && isSeq(b.seq) ? { kind: b.kind, seq: b.seq } : null;
}

/** One entry per member (two tabs are one person), ordered by name then id. */
export function uniquePresence(members: readonly PresenceMember[]): PresenceMember[] {
  const byId = new Map<string, PresenceMember>();
  for (const m of members) if (!byId.has(m.id)) byId.set(m.id, m);
  return [...byId.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
