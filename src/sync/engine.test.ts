import { describe, expect, it } from "vitest";
import { SyncEngine } from "./engine";
import { PULL_PAGE_SIZE, type Op } from "./protocol";
import { overlay } from "./state";
import { MemoryStore } from "./store";
import { FakeServer } from "./testing/fake-server";
import type { FailReason, Transport } from "./transport";

/**
 * The engine's decisions, one at a time: what a form hears back, what
 * happens offline, when it gives up, and what it does for each kind of
 * failure. The simulator covers the combinations.
 */

const G = "00000000-0000-4000-8000-000000000000";
const A = { id: "00000000-0000-4000-8000-000000000010", userId: "user-a", displayName: "Ayesha" };
const B = { id: "00000000-0000-4000-8000-000000000011", userId: "user-b", displayName: "Bilal" };

let counter = 0;
const uuid = () => `20000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

function addExpense(amount = 900, payer = A.id): Op {
  return {
    opId: uuid(),
    kind: "expense.save",
    input: {
      groupId: G,
      expenseId: uuid(),
      expectedVersion: null,
      description: "Chai",
      amount,
      payerId: payer,
      spentOn: "2026-12-24",
      split: { type: "equal", members: [A.id, B.id] },
    },
  };
}

function editExpense(op: Op, expectedVersion: number, amount: number): Op {
  if (op.kind !== "expense.save") throw new Error("not an expense");
  return { opId: uuid(), kind: "expense.save", input: { ...op.input, expectedVersion, amount } };
}

/** A transport to a fake server, with switches for each kind of failure. */
function harness(userId = A.userId, server = new FakeServer(G, [A, B])) {
  const calls = { pull: 0, push: 0 };
  const control: {
    fail: FailReason | null;
    hang: boolean;
    stopAfter: number | null;
    /** While set, pulls wait for it: a run that's visibly under way. */
    gate: Promise<void> | null;
  } = { fail: null, hang: false, stopAfter: null, gate: null };
  const transport: Transport = {
    async pull(_, after) {
      calls.pull++;
      await Promise.resolve();
      if (control.gate) await control.gate;
      if (control.hang) return new Promise(() => {});
      if (control.fail) return { ok: false, reason: control.fail };
      return { ok: true, value: structuredClone(server.read(userId, after, PULL_PAGE_SIZE)) };
    },
    async push(_, ops) {
      calls.push++;
      await Promise.resolve();
      if (control.hang) return new Promise(() => {});
      if (control.fail) return { ok: false, reason: control.fail };
      const take = control.stopAfter === null ? ops : ops.slice(0, control.stopAfter);
      const results = take.map((op) => server.apply(userId, structuredClone(op)));
      return {
        ok: true,
        value: {
          v: 1,
          results,
          ...(take.length < ops.length ? { stopped: "rate_limited" as const } : {}),
        },
      };
    },
  };
  const timers: { fn: () => void; ms: number }[] = [];
  const store = new MemoryStore();
  const engine = new SyncEngine({
    store,
    transport,
    schedule: (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return () => {
        const i = timers.indexOf(timer);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    random: () => 0,
  });
  const fire = () => {
    for (const t of timers.splice(0)) t.fn();
  };
  return { server, engine, store, calls, control, timers, fire };
}

describe("submitting a change", () => {
  it("comes back saved when the server takes it, and the row never blinks out", async () => {
    const h = harness();
    await h.engine.open(G);
    const op = addExpense();
    const seen: boolean[] = [];
    h.engine.subscribe(() => {
      const view = h.engine.group(G);
      seen.push(Object.keys(overlay(view.snapshot, view.outbox).expenses).length === 1);
    });
    expect(await h.engine.submit(G, op, { waitMs: 5000 })).toEqual({ status: "saved" });
    // Shown from the moment it was queued until confirmed, with no gap.
    expect(seen.every(Boolean)).toBe(true);
    const view = h.engine.group(G);
    expect(view.outbox).toEqual([]);
    expect(Object.keys(view.snapshot!.expenses)).toHaveLength(1);
  });

  it("hands a refusal back to an open form and leaves nothing queued", async () => {
    const h = harness();
    await h.engine.open(G);
    const outcome = await h.engine.submit(G, editExpense(addExpense(), 1, 500), {
      waitMs: 5000,
      dropIfRejected: true,
    });
    expect(outcome).toMatchObject({ status: "rejected", kind: "not_found" });
    expect(h.engine.group(G).outbox).toEqual([]);
  });

  it("keeps a refusal as a problem when no form is waiting", async () => {
    const h = harness();
    await h.engine.open(G);
    await h.engine.submit(G, editExpense(addExpense(), 1, 500), { waitMs: 5000 });
    const [item] = h.engine.group(G).outbox;
    expect(item).toMatchObject({ status: "failed", problem: { kind: "not_found" } });
  });

  it("queues offline without touching the network, and sends when back online", async () => {
    const h = harness();
    await h.engine.open(G);
    h.engine.setOnline(false);
    const before = { ...h.calls };
    expect(await h.engine.submit(G, addExpense(), { waitMs: 5000 })).toEqual({ status: "queued" });
    expect(h.calls).toEqual(before);
    expect(h.engine.status().online).toBe(false);

    h.engine.setOnline(true);
    await h.engine.idle();
    expect(h.server.latestExpenses()).toHaveLength(1);
    expect(h.engine.group(G).outbox).toEqual([]);
  });

  it("says queued when the network fails, and retries on its own with backoff", async () => {
    const h = harness();
    await h.engine.open(G);
    h.control.fail = "network";
    expect(await h.engine.submit(G, addExpense(), { waitMs: 5000 })).toEqual({ status: "queued" });
    expect(h.engine.status().reachable).toBe(false);
    expect(h.timers).toHaveLength(1);

    h.control.fail = null;
    h.fire();
    await h.engine.idle();
    expect(h.server.latestExpenses()).toHaveLength(1);
    expect(h.engine.status().reachable).toBe(true);
  });

  it("stops waiting after waitMs on a hung request, keeping the change", async () => {
    const h = harness();
    await h.engine.open(G);
    h.control.hang = true;
    const pending = h.engine.submit(G, addExpense(), { waitMs: 3000 });
    await new Promise((r) => setTimeout(r, 0));
    h.fire(); // the 3 s timer
    expect(await pending).toEqual({ status: "queued" });
    expect(h.engine.group(G).outbox[0]?.status).toBe("pending");
  });
});

describe("failures only the person can fix", () => {
  it("stops for an app update, and doesn't keep asking", async () => {
    const h = harness();
    await h.engine.open(G);
    h.control.fail = "update";
    await h.engine.submit(G, addExpense(), { waitMs: 5000 });
    expect(h.engine.status().blocked).toBe("update");
    const calls = { ...h.calls };
    await h.engine.sync(G);
    expect(h.calls).toEqual(calls);
    expect(h.timers).toEqual([]);
  });

  it("stops when the session has ended", async () => {
    const h = harness();
    await h.engine.open(G);
    h.control.fail = "signed-out";
    await h.engine.sync(G);
    expect(h.engine.status().blocked).toBe("signed-out");
  });

  it("turns queued changes into problems when the group is gone", async () => {
    const h = harness();
    await h.engine.open(G);
    h.engine.setOnline(false);
    await h.engine.submit(G, addExpense(), { waitMs: 0 });
    h.control.fail = "gone";
    h.engine.setOnline(true);
    await h.engine.idle();
    const view = h.engine.group(G);
    expect(view.gone).toBe(true);
    expect(view.outbox[0]).toMatchObject({ status: "failed", problem: { kind: "forbidden" } });
  });
});

describe("running", () => {
  it("pulls what's there and keeps the rest when the write limit stops a batch", async () => {
    const h = harness();
    await h.engine.open(G);
    h.engine.setOnline(false);
    for (let i = 0; i < 3; i++) await h.engine.submit(G, addExpense(100 + i), { waitMs: 0 });
    h.control.stopAfter = 1;
    h.engine.setOnline(true);
    await h.engine.idle();
    expect(h.server.latestExpenses()).toHaveLength(1);
    expect(h.engine.group(G).outbox.filter((i) => i.status === "pending")).toHaveLength(2);
    expect(h.engine.group(G).snapshot!.seq).toBe(1);
    expect(h.timers).toHaveLength(1);

    h.control.stopAfter = null;
    h.fire();
    await h.engine.idle();
    expect(h.server.latestExpenses()).toHaveLength(3);
  });

  it("runs at most one follow-up, however many times it's asked during a run", async () => {
    const h = harness();
    await h.engine.open(G);
    const pullsBefore = h.calls.pull;
    // Asked several times before it starts: one run.
    await Promise.all([1, 2, 3].map(() => h.engine.sync(G)));
    expect(h.calls.pull - pullsBefore).toBe(1);

    // Asked again while a run is under way (a burst of nudges): one more.
    let release = () => {};
    h.control.gate = new Promise((r) => (release = r));
    const first = h.engine.sync(G);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.calls.pull - pullsBefore).toBe(2); // started, held at the gate
    const during = [1, 2, 3, 4].map(() => h.engine.sync(G));
    h.control.gate = null;
    release();
    await Promise.all([first, ...during]);
    expect(h.calls.pull - pullsBefore).toBe(3);
  });

  it("wipes another user's copy on start, and sends its own leftovers", async () => {
    const server = new FakeServer(G, [A, B]);
    const first = harness(A.userId, server);
    await first.engine.start(A.userId);
    await first.engine.open(G);
    first.engine.setOnline(false);
    await first.engine.submit(G, addExpense(), { waitMs: 0 });

    // Same browser, page reloaded: a new engine on the same store.
    const again = new SyncEngine({
      store: first.store,
      transport: harnessTransport(server, A.userId),
    });
    await again.start(A.userId);
    await again.idle();
    expect(server.latestExpenses()).toHaveLength(1);

    // Bilal signs in on this browser: Ayesha's copy goes.
    await first.store.add({ groupId: G, op: addExpense(), status: "pending", madeAt: 0 });
    const bilal = new SyncEngine({
      store: first.store,
      transport: harnessTransport(server, B.userId),
    });
    await bilal.start(B.userId);
    expect(await first.store.owner()).toBe(B.userId);
    expect(await first.store.snapshot(G)).toBeNull();
    expect(await first.store.outbox(G)).toEqual([]);
    expect(server.latestExpenses()).toHaveLength(1);
  });

  it("counts changes not yet sent, for the sign-out warning", async () => {
    const h = harness();
    await h.engine.open(G);
    h.engine.setOnline(false);
    await h.engine.submit(G, addExpense(), { waitMs: 0 });
    await h.engine.submit(G, addExpense(), { waitMs: 0 });
    expect(await h.engine.unsentCount()).toBe(2);
    await h.engine.wipe();
    expect(await h.engine.unsentCount()).toBe(0);
    expect(h.engine.group(G).loaded).toBe(false);
  });

  it("forgets the saved offline screens along with the copy (sign-out, or another user)", async () => {
    const server = new FakeServer(G, [A, B]);
    const store = new MemoryStore();
    const wipes: string[] = [];
    const engineFor = (userId: string) =>
      new SyncEngine({
        store,
        transport: harnessTransport(server, userId),
        onWipe: async () => {
          wipes.push(userId);
        },
      });

    // Ayesha's first sign-in: the browser doesn't know whose anything is yet, so it starts clean.
    await engineFor(A.userId).start(A.userId);
    expect(wipes).toEqual([A.userId]);

    // Ayesha again, after a reload: her own screens stay.
    await engineFor(A.userId).start(A.userId);
    expect(wipes).toEqual([A.userId]);

    // Bilal signs in on the same browser: Ayesha's saved screens go.
    const bilal = engineFor(B.userId);
    await bilal.start(B.userId);
    expect(wipes).toEqual([A.userId, B.userId]);

    // Bilal signs out.
    await bilal.wipe();
    expect(wipes).toEqual([A.userId, B.userId, B.userId]);
  });
});

function harnessTransport(server: FakeServer, userId: string): Transport {
  return {
    async pull(_, after) {
      return { ok: true, value: structuredClone(server.read(userId, after, PULL_PAGE_SIZE)) };
    },
    async push(_, ops) {
      return { ok: true, value: { v: 1, results: ops.map((op) => server.apply(userId, op)) } };
    },
  };
}
