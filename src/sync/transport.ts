import {
  parsePullPage,
  parsePushResponse,
  SYNC_HEADER,
  SYNC_PROTOCOL,
  type Op,
  type PullPage,
  type PushResponse,
} from "./protocol";

/**
 * Why a request didn't produce an answer.
 *
 *   network       no answer at all (offline, timeout, dropped): try again later
 *   busy          the server answered "not now" (rate limit, outage): later
 *   update        this app is older than the server's protocol: reload
 *   signed-out    the session ended: sign in again
 *   gone          the group isn't there for this user any more
 */
export type FailReason = "network" | "busy" | "update" | "signed-out" | "gone";

export type Outcome<T> = { ok: true; value: T } | { ok: false; reason: FailReason };

export interface Transport {
  pull(groupId: string, after: number): Promise<Outcome<PullPage>>;
  push(groupId: string, ops: readonly Op[]): Promise<Outcome<PushResponse>>;
}

/** How long one request may take before it counts as lost. 3G can be slow; a hung request mustn't block the queue. */
const REQUEST_TIMEOUT_MS = 20_000;

function reasonFor(status: number): FailReason {
  if (status === 426) return "update";
  if (status === 401) return "signed-out";
  if (status === 404 || status === 403) return "gone";
  return "busy";
}

async function request<T>(
  url: string,
  init: RequestInit,
  parse: (value: unknown) => T | null,
): Promise<Outcome<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { ...init.headers, [SYNC_HEADER]: String(SYNC_PROTOCOL) },
    });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (!response.ok) return { ok: false, reason: reasonFor(response.status) };
  const value = parse(await response.json().catch(() => null));
  // An answer we can't read (a captive portal's page, say) is as good as none.
  return value ? { ok: true, value } : { ok: false, reason: "network" };
}

/** The real thing: the app's own sync endpoint, with the session cookie. */
export const httpTransport: Transport = {
  pull: (groupId, after) =>
    request(`/api/groups/${groupId}/sync?after=${after}`, { method: "GET" }, parsePullPage),
  push: (groupId, ops) =>
    request(
      `/api/groups/${groupId}/sync`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ops }),
      },
      parsePushResponse,
    ),
};
