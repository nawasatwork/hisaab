"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Ledger } from "@/server/ledger";
import { getSyncEngine } from "./client";
import {
  EMPTY_VIEW,
  INITIAL_STATUS,
  type EngineStatus,
  type GroupView,
  type SyncEngine,
} from "./engine";
import { deriveLedger, overlay, type DeviceLedger, type Overlaid } from "./state";

const noSubscribe = () => () => {};

/** The engine in the browser; null while rendering on the server. */
export function useSyncEngine(userId: string): SyncEngine | null {
  return typeof window === "undefined" ? null : getSyncEngine(userId);
}

/** Online, reachable, or blocked: for the banner. */
export function useSyncStatus(engine: SyncEngine | null): EngineStatus {
  return useSyncExternalStore(
    engine?.subscribe ?? noSubscribe,
    () => engine?.status() ?? INITIAL_STATUS,
    () => INITIAL_STATUS,
  );
}

export type GroupSync = {
  view: GroupView;
  /** What the screen shows: the device's copy once it has one, the server's first render until then. */
  ledger: DeviceLedger;
  /** The records behind it, with queued changes applied (to edit one offline). */
  records: Overlaid;
};

/**
 * A group's data for the screen (ADR 0012). The server renders the first
 * paint; the device copy takes over as soon as it's there, and from then on
 * every change (yours, queued, or someone else's) shows from the device.
 */
export function useGroupSync(
  engine: SyncEngine | null,
  groupId: string,
  serverLedger: Ledger,
): GroupSync {
  const view = useSyncExternalStore(
    engine?.subscribe ?? noSubscribe,
    () => engine?.group(groupId) ?? EMPTY_VIEW,
    () => EMPTY_VIEW,
  );

  useEffect(() => {
    void engine?.open(groupId);
  }, [engine, groupId]);

  return useMemo(() => {
    if (!view.snapshot) {
      return {
        view,
        ledger: { ...serverLedger, pendingIds: new Set<string>(), problems: [] },
        records: overlay(null, []),
      };
    }
    return {
      view,
      ledger: deriveLedger(view.snapshot, view.outbox),
      records: overlay(view.snapshot, view.outbox),
    };
  }, [view, serverLedger]);
}
