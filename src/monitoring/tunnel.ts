import {
  getEnvelopeEndpointWithUrlEncodedAuth,
  makeDsn,
  parseEnvelope,
  serializeEnvelope,
  type Envelope,
  type ErrorEvent,
} from "@sentry/core";
import { scrubEvent } from "./scrub";

/**
 * The browser's error reports reach Sentry through this site
 * (`/api/monitoring`), not directly (ADR 0014):
 *
 * - the Content-Security-Policy stays "this site only" for connections;
 * - the DSN is read on the server at request time, so the browser bundle
 *   doesn't depend on how the app was built;
 * - each report is scrubbed again here, whatever the browser sent;
 * - only error reports pass: this is not a relay for anything else.
 */

/** A report bigger than this is refused. Real error events are a few KB. */
export const MAX_ENVELOPE_BYTES = 64 * 1024;

const ALLOWED_ITEMS = new Set(["event", "client_report"]);

export type Forward = { url: string; body: string | Uint8Array };

/**
 * Checks and rewrites one browser envelope for the configured Sentry
 * project; null if it isn't something we pass on.
 */
export function prepareForward(raw: string, dsn: string): Forward | null {
  const target = makeDsn(dsn);
  if (!target) return null;
  if (new TextEncoder().encode(raw).length > MAX_ENVELOPE_BYTES) return null;

  let envelope: Envelope;
  try {
    envelope = parseEnvelope(raw);
  } catch {
    return null;
  }
  const [header, items] = envelope;
  if (items.length === 0) return null;

  const kept: unknown[] = [];
  for (const [itemHeader, payload] of items) {
    const type = (itemHeader as { type?: string }).type;
    if (!type || !ALLOWED_ITEMS.has(type)) return null;
    if (type === "event") {
      if (typeof payload !== "object" || payload === null) return null;
      const event = scrubEvent(payload as ErrorEvent);
      kept.push([{ type: "event" }, event]);
    } else {
      kept.push([itemHeader, payload]);
    }
  }

  const rewritten = [
    // Our DSN, not whatever the browser put there.
    { event_id: (header as { event_id?: string }).event_id, sent_at: new Date().toISOString() },
    kept,
  ] as unknown as Envelope;
  return {
    url: getEnvelopeEndpointWithUrlEncodedAuth(target),
    body: serializeEnvelope(rewritten),
  };
}
