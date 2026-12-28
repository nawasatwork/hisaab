import type { BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Page views for Vercel Web Analytics (ADR 0014): no cookies, so no consent
 * banner, and addresses are reduced to the kind of screen before they leave.
 * An invite link's token never leaves, and neither do group, expense or
 * payment ids, or any query string.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** "/groups/<uuid>/expenses/<uuid>?x" → "/groups/[id]/expenses/[id]"; "/join/<token>" → "/join/[token]". */
export function anonymizePath(path: string): string {
  const bare = path.split(/[?#]/)[0] ?? "/";
  return bare.replace(UUID, "[id]").replace(/^\/join\/[^/]+/, "/join/[token]");
}

export function anonymizeEvent(event: BeforeSendEvent): BeforeSendEvent {
  const url = new URL(event.url);
  return { ...event, url: `${url.origin}${anonymizePath(url.pathname)}` };
}
