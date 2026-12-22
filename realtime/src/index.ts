import { DurableObject } from "cloudflare:workers";

/**
 * Hisaab real-time service (scaffold, M0).
 *
 * Design (ADR 0002): this service only ever sends NUDGES ("group X's latest
 * sequence number is now N"). It never carries ledger data. Clients that get a
 * nudge pull the changes through the app's sync endpoint, so ordering and
 * de-duplication come from the server's sequence numbers, not from the socket.
 * A lost nudge is harmless: clients also pull on reconnect and on focus.
 *
 * One Durable Object per group holds that group's open sockets. M5 adds
 * authentication, the publish endpoint and the WebSocket handling.
 */
export class GroupRoom extends DurableObject<Env> {
  override async fetch(): Promise<Response> {
    return new Response("Not implemented until M5", { status: 501 });
  }
}

export default {
  async fetch(request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ status: "ok", service: "hisaab-realtime" });
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
