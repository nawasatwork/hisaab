import { DurableObject } from "cloudflare:workers";
import {
  CLOSE_PASS_EXPIRED,
  CLOSE_PASS_INVALID,
  PING,
  PONG,
  parseClientMessage,
  parsePublishBody,
  uniquePresence,
  type PresenceMember,
  type ServerMessage,
} from "../../src/lib/realtime/protocol";
import { nowSeconds, verifyPass, type ConnectClaims } from "../../src/lib/realtime/token";

/**
 * Hisaab real-time service (ADR 0002, ADR 0011).
 *
 * It only ever sends NUDGES ("group X changed; its latest seq is N") and who
 * has the group open. It never sees ledger data. Browsers that get a nudge
 * re-read the group from the app, so ordering and de-duplication come from
 * the server's sequence numbers, not from the socket. A lost nudge is
 * harmless: browsers also re-read after reconnecting and when the tab
 * returns while disconnected.
 *
 * One Durable Object per group holds that group's sockets, with the
 * hibernation API: an idle room is evicted from memory and costs nothing,
 * and pings are answered without waking it.
 */

/** What each socket remembers about its member, across hibernation. */
type Attachment = { groupId: string; memberId: string; name: string; exp: number };

/** Headers the Worker sets for its room after checking the pass. Never from a browser. */
const GROUP = "x-hisaab-group";
const MEMBER = "x-hisaab-member";
const NAME = "x-hisaab-name";
const EXPIRES = "x-hisaab-exp";

export class GroupRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/connect") {
      const { 0: client, 1: server } = new WebSocketPair();
      const attachment: Attachment = {
        groupId: request.headers.get(GROUP) ?? "",
        memberId: request.headers.get(MEMBER) ?? "",
        name: request.headers.get(NAME) ?? "",
        exp: Number(request.headers.get(EXPIRES)),
      };
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(attachment);
      // Tell the newcomer the latest seq this room has announced, so a change
      // made between their page loading and this socket opening isn't missed.
      const lastSeq = await this.ctx.storage.get<number>("lastSeq");
      if (lastSeq !== undefined) {
        send(server, { type: "changed", kind: "ledger", seq: lastSeq });
      }
      this.broadcastPresence();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/publish" && request.method === "POST") {
      const body = parsePublishBody(await request.json().catch(() => null));
      if (!body) return new Response("Bad request", { status: 400 });
      if (body.kind === "ledger") {
        const previous = (await this.ctx.storage.get<number>("lastSeq")) ?? 0;
        if (body.seq > previous) await this.ctx.storage.put("lastSeq", body.seq);
      }
      this.broadcast({ type: "changed", kind: body.kind, seq: body.seq });
      return new Response(null, { status: 204 });
    }

    return new Response("Not found", { status: 404 });
  }

  /** The browser renews its pass every few minutes; nothing else is accepted. */
  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const renew = parseClientMessage(typeof message === "string" ? message : null);
    const current = ws.deserializeAttachment() as Attachment | null;
    const claims =
      renew && this.env.REALTIME_SECRET
        ? await verifyPass(this.env.REALTIME_SECRET, renew.pass, "connect")
        : null;
    if (!claims || !current || claims.m !== current.memberId || claims.g !== current.groupId) {
      closeQuietly(ws, CLOSE_PASS_INVALID, "invalid pass");
      return;
    }
    ws.serializeAttachment({ ...current, name: claims.n, exp: claims.exp } satisfies Attachment);
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    closeQuietly(ws, code === 1005 ? 1000 : code, reason);
    this.broadcastPresence(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.broadcastPresence(ws);
  }

  /**
   * Send to every socket whose pass is still valid. A socket whose pass ran
   * out (someone who stopped renewing, or was removed from the group) is
   * closed instead, so it stops hearing about the group.
   */
  private broadcast(message: ServerMessage, except?: WebSocket): PresenceMember[] {
    const now = nowSeconds();
    const present: PresenceMember[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const who = ws.deserializeAttachment() as Attachment | null;
      if (!who || who.exp <= now) {
        closeQuietly(ws, CLOSE_PASS_EXPIRED, "pass expired");
        continue;
      }
      present.push({ id: who.memberId, name: who.name });
      send(ws, message);
    }
    return present;
  }

  private broadcastPresence(leaving?: WebSocket): void {
    const now = nowSeconds();
    const members = this.ctx
      .getWebSockets()
      .filter((ws) => ws !== leaving)
      .map((ws) => ws.deserializeAttachment() as Attachment | null)
      .filter((who): who is Attachment => !!who && who.exp > now)
      .map((who) => ({ id: who.memberId, name: who.name }));
    this.broadcast({ type: "presence", members: uniquePresence(members) }, leaving);
  }
}

function send(ws: WebSocket, message: ServerMessage): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // The socket is closing; its close handler updates presence.
  }
}

function closeQuietly(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // Already closed.
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return json({ status: "ok", service: "hisaab-realtime" });
    }

    const secret = env.REALTIME_SECRET;
    if (!secret) {
      console.error("REALTIME_SECRET is not set on the worker");
      return json({ error: "not configured" }, 503);
    }

    // A browser opens a socket with a pass from the app. Browsers can't set
    // headers on a WebSocket, so the pass travels in the query string; it
    // lasts minutes and only lets you hear "seq moved" and who's here.
    if (url.pathname === "/connect") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return json({ error: "expected a WebSocket" }, 426);
      }
      const claims = await verifyPass(secret, url.searchParams.get("pass") ?? "", "connect");
      if (!claims) {
        // Visible in the dashboard's logs (observability). Never logs the pass.
        console.warn("connect refused: pass missing, expired or not signed with this secret");
        return json({ error: "invalid pass" }, 401);
      }
      return roomFor(env, claims.g).fetch("https://room/connect", {
        headers: memberHeaders(claims, request),
      });
    }

    // The app announces a change, right after its write commits.
    if (url.pathname === "/publish" && request.method === "POST") {
      const auth = request.headers.get("Authorization") ?? "";
      const claims = await verifyPass(secret, auth.replace(/^Bearer /, ""), "publish");
      if (!claims) {
        console.warn("publish refused: pass missing, expired or not signed with this secret");
        return json({ error: "invalid pass" }, 401);
      }
      return roomFor(env, claims.g).fetch("https://room/publish", {
        method: "POST",
        body: await request.text(),
      });
    }

    return json({ error: "not found" }, 404);
  },
} satisfies ExportedHandler<Env>;

function roomFor(env: Env, groupId: string) {
  return env.GROUP_ROOM.get(env.GROUP_ROOM.idFromName(groupId));
}

function memberHeaders(claims: ConnectClaims, request: Request): Headers {
  const headers = new Headers(request.headers);
  headers.set(GROUP, claims.g);
  headers.set(MEMBER, claims.m);
  headers.set(NAME, claims.n);
  headers.set(EXPIRES, String(claims.exp));
  return headers;
}
