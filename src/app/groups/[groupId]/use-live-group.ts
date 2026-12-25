"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  MAX_FAILED_ATTEMPTS,
  othersViewing,
  passUsable,
  reconnectDelay,
  shouldRefresh,
} from "@/lib/realtime/client-logic";
import {
  CLOSE_PASS_EXPIRED,
  CLOSE_PASS_INVALID,
  PING,
  PONG,
  parseServerMessage,
  type ClientMessage,
  type PresenceMember,
} from "@/lib/realtime/protocol";
import { liveTicket, type LiveTicket } from "@/server/live-actions";

/** Renew the 5-minute pass well before it runs out. */
const RENEW_MS = 4 * 60_000;
/** Keep the socket from being dropped as idle by proxies and phones. */
const PING_MS = 30_000;

export type LiveGroup = {
  /** The other members who have this group open right now. */
  viewing: PresenceMember[];
  /** Bumped each time a live update brought someone else's change. */
  liveUpdates: number;
};

/**
 * Keep the group screen live (ADR 0011, ADR 0012). One socket per open
 * group. When it says the ledger changed, the sync engine pulls just the new
 * changes (unless the device already has them). When people or invites
 * change, the page's server data is re-read (router.refresh), and the ledger
 * is pulled too, since its member list comes with every pull.
 *
 * - Refreshes never overlap: a nudge during a refresh queues one more, so
 *   screens move forward in order. The engine does the same for pulls.
 * - After a reconnect, or when the tab returns while disconnected, both are
 *   brought up to date once: nudges sent meanwhile were lost, by design.
 * - Reconnects back off with jitter (client-logic.ts), reuse the pass while
 *   it's valid, and stop after MAX_FAILED_ATTEMPTS until the tab or the
 *   network comes back, so a broken service costs nothing.
 */
export function useLiveGroup({
  groupId,
  meId,
  getSeq,
  syncLedger,
}: {
  groupId: string;
  meId: string;
  /** The ledger seq the device has now (read at the moment of asking). */
  getSeq: () => number;
  /** Pull the ledger's new changes. */
  syncLedger: () => Promise<void>;
}): LiveGroup {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [viewing, setViewing] = useState<PresenceMember[]>([]);
  const [liveUpdates, setLiveUpdates] = useState(0);

  // The socket's callbacks outlive renders; these refs give them the latest values.
  const refreshingRef = useRef(false);
  const queuedRef = useRef(false);
  const connectedRef = useRef(false);
  const ledgerRef = useRef({ getSeq, syncLedger });
  useEffect(() => {
    ledgerRef.current = { getSeq, syncLedger };
  }, [getSeq, syncLedger]);

  /** Pull the ledger; count it if someone else's change arrived. */
  const pullLedger = useRef(async () => {
    const before = ledgerRef.current.getSeq();
    await ledgerRef.current.syncLedger();
    if (ledgerRef.current.getSeq() > before) setLiveUpdates((n) => n + 1);
  });

  const requestRefresh = useRef(() => {});
  useEffect(() => {
    requestRefresh.current = () => {
      if (refreshingRef.current) {
        queuedRef.current = true;
        return;
      }
      refreshingRef.current = true;
      startTransition(() => router.refresh());
    };
  }, [router]);

  // When a refresh lands, run the one queued meanwhile, if any.
  useEffect(() => {
    if (refreshing || !refreshingRef.current) return;
    refreshingRef.current = false;
    if (queuedRef.current) {
      queuedRef.current = false;
      requestRefresh.current();
    }
  }, [refreshing]);

  /** Everything may be out of date: people and invites, and the ledger. */
  const catchUp = useRef(() => {
    requestRefresh.current();
    void pullLedger.current();
  });

  useEffect(() => {
    let socket: WebSocket | null = null;
    let ticket: LiveTicket | undefined;
    let stopped = false;
    let attempt = 0;
    let hasOpened = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let renewTimer: ReturnType<typeof setInterval> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;

    const retryLater = () => {
      if (stopped || attempt >= MAX_FAILED_ATTEMPTS) return; // until the tab or network returns
      retryTimer = setTimeout(connect, reconnectDelay(attempt++, Math.random()));
    };

    async function connect() {
      if (stopped) return;
      if (!ticket || !passUsable(ticket.expiresAt, Date.now())) {
        const fresh = await liveTicket(groupId).catch(() => undefined);
        if (stopped) return;
        if (fresh === null) return; // live updates off, or not a member: don't retry
        if (!fresh) return retryLater();
        ticket = fresh;
      }

      const ws = new WebSocket(`${ticket.url}?pass=${encodeURIComponent(ticket.pass)}`);
      socket = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        connectedRef.current = true;
        attempt = 0;
        // Anything announced while we were away was lost: catch up once.
        if (hasOpened) catchUp.current();
        hasOpened = true;
        pingTimer = setInterval(() => ws.send(PING), PING_MS);
        renewTimer = setInterval(async () => {
          const fresh = await liveTicket(groupId).catch(() => undefined);
          if (fresh && ws.readyState === WebSocket.OPEN) {
            ticket = fresh;
            ws.send(JSON.stringify({ type: "renew", pass: fresh.pass } satisfies ClientMessage));
          }
        }, RENEW_MS);
      };
      ws.onmessage = (event) => {
        if (event.data === PONG) return;
        const message = parseServerMessage(event.data);
        if (message?.type === "changed" && shouldRefresh(message, ledgerRef.current.getSeq())) {
          if (message.kind === "members") catchUp.current();
          else void pullLedger.current();
        } else if (message?.type === "presence") {
          setViewing(othersViewing(message.members, meId));
        }
      };
      ws.onclose = (event) => {
        connectedRef.current = false;
        clearInterval(pingTimer);
        clearInterval(renewTimer);
        setViewing([]);
        if (socket === ws) socket = null;
        if (stopped) return;
        if (event.code === CLOSE_PASS_EXPIRED || event.code === CLOSE_PASS_INVALID) {
          ticket = undefined;
        }
        // A pass that ran out on a working connection is routine (a missed
        // renewal): reconnect with a new one now. Anything else backs off.
        if (opened && event.code === CLOSE_PASS_EXPIRED) {
          attempt = 0;
          void connect();
        } else {
          retryLater();
        }
      };
    }

    // Disconnected and the tab comes back (or the network does): catch up,
    // and reconnect now instead of waiting out the backoff.
    const onReturn = () => {
      if (document.visibilityState !== "visible" || connectedRef.current) return;
      catchUp.current();
      if (!socket) {
        clearTimeout(retryTimer);
        attempt = 0;
        void connect();
      }
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("online", onReturn);

    void connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      clearInterval(renewTimer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("online", onReturn);
      socket?.close(1000, "left the group screen");
    };
  }, [groupId, meId]);

  return { viewing, liveUpdates };
}
