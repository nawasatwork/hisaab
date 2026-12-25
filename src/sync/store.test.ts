import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { IdbStore } from "./idb-store";
import type { Op } from "./protocol";
import type { GroupSnapshot, OutboxItem } from "./state";
import { MemoryStore, type SyncStore } from "./store";

/**
 * The same promises from both stores: the engine (and the simulator) run on
 * the in-memory one, the browser on IndexedDB.
 */

const G1 = "00000000-0000-4000-8000-000000000001";
const G2 = "00000000-0000-4000-8000-000000000002";

const snapshot = (groupId: string, seq: number): GroupSnapshot => ({
  groupId,
  currency: "PKR",
  seq,
  members: [],
  expenses: {},
  payments: {},
});

const op: Op = {
  opId: "00000000-0000-4000-8000-0000000000aa",
  kind: "expense.delete",
  expenseId: "00000000-0000-4000-8000-0000000000bb",
  expectedVersion: 1,
};

const item = (
  groupId: string,
  status: OutboxItem["status"] = "pending",
): Omit<OutboxItem, "n"> => ({
  groupId,
  op,
  status,
  madeAt: 1,
});

let dbCount = 0;
const stores: [string, () => SyncStore][] = [
  ["memory", () => new MemoryStore()],
  ["IndexedDB", () => new IdbStore(`hisaab-test-${++dbCount}`)],
];

describe.each(stores)("%s store", (_, make) => {
  it("keeps one snapshot per group, replaced on save", async () => {
    const store = make();
    expect(await store.snapshot(G1)).toBeNull();
    await store.saveSnapshot(snapshot(G1, 3));
    await store.saveSnapshot(snapshot(G1, 5));
    await store.saveSnapshot(snapshot(G2, 1));
    expect((await store.snapshot(G1))?.seq).toBe(5);
    expect((await store.snapshot(G2))?.seq).toBe(1);
  });

  it("numbers queued changes in order and returns them per group", async () => {
    const store = make();
    const a = await store.add(item(G1));
    const b = await store.add(item(G2));
    const c = await store.add(item(G1));
    expect(a < b && b < c).toBe(true);
    expect((await store.outbox(G1)).map((i) => i.n)).toEqual([a, c]);
    expect((await store.outbox(G2)).map((i) => i.n)).toEqual([b]);
  });

  it("updates and removes by number, and never brings a removed one back", async () => {
    const store = make();
    const a = await store.add(item(G1));
    const b = await store.add(item(G1));
    const [first] = await store.outbox(G1);
    await store.remove([b]);
    await store.update([
      { ...first!, status: "failed", problem: { kind: "conflict", error: "x" } },
      { ...first!, n: b, status: "done" },
    ]);
    const left = await store.outbox(G1);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ n: a, status: "failed" });
  });

  it("lists groups with changes still to send, not ones with only refusals", async () => {
    const store = make();
    await store.add(item(G1, "failed"));
    await store.add(item(G2));
    expect(await store.groupsWithPending()).toEqual([G2]);
  });

  it("forgets a group, or everything, and remembers the owner until cleared", async () => {
    const store = make();
    await store.setOwner("user-1");
    await store.saveSnapshot(snapshot(G1, 1));
    await store.saveSnapshot(snapshot(G2, 1));
    await store.add(item(G1));
    await store.add(item(G2));
    await store.deleteGroup(G1);
    expect(await store.snapshot(G1)).toBeNull();
    expect(await store.outbox(G1)).toEqual([]);
    expect(await store.outbox(G2)).toHaveLength(1);
    expect(await store.owner()).toBe("user-1");

    await store.clear();
    expect(await store.owner()).toBeNull();
    expect(await store.snapshot(G2)).toBeNull();
    expect(await store.outbox(G2)).toEqual([]);
  });
});
