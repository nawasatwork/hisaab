import { forgetSavedScreens } from "@/pwa/client";
import { SyncEngine } from "./engine";
import { IdbStore } from "./idb-store";
import { MemoryStore, type SyncStore } from "./store";
import { httpTransport } from "./transport";

/**
 * The one sync engine for this browser tab (ADR 0012), created on first use
 * for the signed-in user, and wired to the browser's signals:
 *
 *   online / offline   send at once when the network returns
 *   tab visible again  catch up (phones pause background tabs)
 *   other tabs         a BroadcastChannel says "group X changed in storage"
 */

const CHANNEL = "hisaab-sync";

let current: { userId: string; engine: SyncEngine } | null = null;

function makeStore(): SyncStore {
  // Some private-browsing modes have no IndexedDB: work in memory, as before M6.
  return typeof indexedDB === "undefined" ? new MemoryStore() : new IdbStore();
}

export function getSyncEngine(userId: string): SyncEngine {
  if (current?.userId === userId) return current.engine;

  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL);
  const engine = new SyncEngine({
    store: makeStore(),
    transport: httpTransport,
    broadcast: (groupId) => channel?.postMessage({ groupId }),
    onWipe: () => forgetSavedScreens().catch(() => {}),
  });
  current = { userId, engine };

  if (channel) {
    channel.onmessage = (event: MessageEvent<{ groupId?: unknown }>) => {
      const groupId = event.data?.groupId;
      if (typeof groupId === "string" && engine.group(groupId).loaded) void engine.reload(groupId);
    };
  }
  engine.setOnline(navigator.onLine);
  window.addEventListener("online", () => engine.setOnline(true));
  window.addEventListener("offline", () => engine.setOnline(false));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") engine.setOnline(navigator.onLine);
  });

  void engine.start(userId);
  return engine;
}

/** How many changes on this device haven't been sent yet (for the sign-out warning). */
export async function unsentOnDevice(): Promise<number> {
  if (current) return current.engine.unsentCount();
  const store = makeStore();
  let count = 0;
  for (const groupId of await store.groupsWithPending()) {
    count += (await store.outbox(groupId)).filter((i) => i.status === "pending").length;
  }
  return count;
}

/** Sign-out: nothing of this user's stays on the device. */
export async function wipeDevice(): Promise<void> {
  if (current) await current.engine.wipe();
  else await Promise.all([makeStore().clear(), forgetSavedScreens().catch(() => {})]);
  current = null;
}
