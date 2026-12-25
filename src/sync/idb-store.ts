import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { GroupSnapshot, OutboxItem } from "./state";
import type { SyncStore } from "./store";

/**
 * The browser's copy, in IndexedDB (ADR 0012). One database per browser
 * profile, owned by one signed-in user at a time.
 *
 *   meta       "owner" → the user id this data belongs to
 *   snapshots  one record per group: the confirmed copy and its cursor
 *   outbox     queued changes; IndexedDB numbers them (autoIncrement), so
 *              two tabs adding at once still get distinct, ordered places
 *
 * A group's snapshot is one record, rewritten after each pull. Simple and
 * atomic; fine for a group's history (a few hundred KB at most). If big
 * groups ever make that slow, split records out by expense.
 */

const DB_NAME = "hisaab";
const DB_VERSION = 1;

interface HisaabDb extends DBSchema {
  meta: { key: string; value: string };
  snapshots: { key: string; value: GroupSnapshot };
  outbox: { key: number; value: OutboxItem; indexes: { byGroup: string } };
}

export class IdbStore implements SyncStore {
  private db: Promise<IDBPDatabase<HisaabDb>> | null = null;

  /** `name` only differs in tests, to keep them apart. */
  constructor(private readonly name = DB_NAME) {}

  private open(): Promise<IDBPDatabase<HisaabDb>> {
    if (!this.db) {
      this.db = openDB<HisaabDb>(this.name, DB_VERSION, {
        upgrade(db) {
          db.createObjectStore("meta");
          db.createObjectStore("snapshots", { keyPath: "groupId" });
          const outbox = db.createObjectStore("outbox", { keyPath: "n", autoIncrement: true });
          outbox.createIndex("byGroup", "groupId");
        },
        // A newer tab wants to upgrade the schema: step aside.
        blocking: () => {
          void this.db?.then((db) => db.close());
          this.db = null;
        },
      });
    }
    return this.db;
  }

  async owner() {
    return (await (await this.open()).get("meta", "owner")) ?? null;
  }
  async setOwner(userId: string) {
    await (await this.open()).put("meta", userId, "owner");
  }
  async clear() {
    const db = await this.open();
    const tx = db.transaction(["meta", "snapshots", "outbox"], "readwrite");
    await Promise.all([
      tx.objectStore("meta").clear(),
      tx.objectStore("snapshots").clear(),
      tx.objectStore("outbox").clear(),
      tx.done,
    ]);
  }
  async snapshot(groupId: string) {
    return (await (await this.open()).get("snapshots", groupId)) ?? null;
  }
  async saveSnapshot(snapshot: GroupSnapshot) {
    await (await this.open()).put("snapshots", snapshot);
  }
  async deleteGroup(groupId: string) {
    const db = await this.open();
    const tx = db.transaction(["snapshots", "outbox"], "readwrite");
    await tx.objectStore("snapshots").delete(groupId);
    const keys = await tx.objectStore("outbox").index("byGroup").getAllKeys(groupId);
    await Promise.all(keys.map((n) => tx.objectStore("outbox").delete(n)));
    await tx.done;
  }
  async outbox(groupId: string) {
    const items = await (await this.open()).getAllFromIndex("outbox", "byGroup", groupId);
    return items.sort((a, b) => a.n - b.n);
  }
  async groupsWithPending() {
    const items = await (await this.open()).getAll("outbox");
    return [...new Set(items.filter((i) => i.status !== "failed").map((i) => i.groupId))];
  }
  async add(item: Omit<OutboxItem, "n">) {
    // autoIncrement fills in `n`.
    return (await (await this.open()).add("outbox", item as OutboxItem)) as number;
  }
  async update(items: readonly OutboxItem[]) {
    const db = await this.open();
    const tx = db.transaction("outbox", "readwrite");
    for (const item of items) {
      // Only items still there: one removed meanwhile (another tab) stays removed.
      if (await tx.store.getKey(item.n)) await tx.store.put(item);
    }
    await tx.done;
  }
  async remove(ns: readonly number[]) {
    const db = await this.open();
    const tx = db.transaction("outbox", "readwrite");
    await Promise.all([...ns.map((n) => tx.store.delete(n)), tx.done]);
  }
}
