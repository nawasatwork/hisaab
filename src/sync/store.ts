import type { GroupSnapshot, OutboxItem } from "./state";

/**
 * Where a device keeps its copy (ADR 0012). The browser uses IndexedDB
 * (idb-store.ts); tests and the simulator use the in-memory one below. Both
 * keep the same promises, so the engine can't tell them apart.
 */
export interface SyncStore {
  /** Whose data this is. A different user signing in wipes it first. */
  owner(): Promise<string | null>;
  setOwner(userId: string): Promise<void>;
  /** Forget everything: on sign-out, or when someone else signs in. */
  clear(): Promise<void>;

  snapshot(groupId: string): Promise<GroupSnapshot | null>;
  saveSnapshot(snapshot: GroupSnapshot): Promise<void>;
  deleteGroup(groupId: string): Promise<void>;

  /** The group's queued changes, in the order they were made. */
  outbox(groupId: string): Promise<OutboxItem[]>;
  /** Groups that have changes waiting to be sent. */
  groupsWithPending(): Promise<string[]>;
  /** Queue a change. Returns its place in line (`n`), assigned by the store. */
  add(item: Omit<OutboxItem, "n">): Promise<number>;
  update(items: readonly OutboxItem[]): Promise<void>;
  remove(ns: readonly number[]): Promise<void>;
}

const copy = <T>(value: T): T => structuredClone(value);

/** A store that lives only as long as the page: for tests and the simulator. */
export class MemoryStore implements SyncStore {
  private ownerId: string | null = null;
  private snapshots = new Map<string, GroupSnapshot>();
  private items = new Map<number, OutboxItem>();
  private nextN = 1;

  async owner() {
    return this.ownerId;
  }
  async setOwner(userId: string) {
    this.ownerId = userId;
  }
  async clear() {
    this.ownerId = null;
    this.snapshots.clear();
    this.items.clear();
  }
  async snapshot(groupId: string) {
    const found = this.snapshots.get(groupId);
    return found ? copy(found) : null;
  }
  async saveSnapshot(snapshot: GroupSnapshot) {
    this.snapshots.set(snapshot.groupId, copy(snapshot));
  }
  async deleteGroup(groupId: string) {
    this.snapshots.delete(groupId);
    for (const [n, item] of this.items) if (item.groupId === groupId) this.items.delete(n);
  }
  async outbox(groupId: string) {
    return [...this.items.values()]
      .filter((i) => i.groupId === groupId)
      .sort((a, b) => a.n - b.n)
      .map(copy);
  }
  async groupsWithPending() {
    const groups = new Set<string>();
    for (const item of this.items.values()) if (item.status !== "failed") groups.add(item.groupId);
    return [...groups];
  }
  async add(item: Omit<OutboxItem, "n">) {
    const n = this.nextN++;
    this.items.set(n, copy({ ...item, n }));
    return n;
  }
  async update(items: readonly OutboxItem[]) {
    for (const item of items) if (this.items.has(item.n)) this.items.set(item.n, copy(item));
  }
  async remove(ns: readonly number[]) {
    for (const n of ns) this.items.delete(n);
  }
}
