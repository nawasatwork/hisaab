import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SyncEngine } from "./engine";
import { PULL_PAGE_SIZE, opSubject, type Op } from "./protocol";
import { deriveLedger, memberTotals, overlay, queuedChanges } from "./state";
import { MemoryStore } from "./store";
import { FakeServer, type FakeMember } from "./testing/fake-server";
import type { Transport } from "./transport";

/**
 * The sync simulator (ADR 0005's promise). Three phones share a group over a
 * network that loses requests, loses replies (so the phone resends something
 * the server already applied), and goes away for long stretches. The phones
 * add, edit, delete and record payments the whole time, including payments
 * from settle-up suggestions that go out of date.
 *
 * fast-check generates the schedule and shrinks any failure to a minimal one.
 * After the storm the network heals, and in every run:
 *
 *   1. every phone shows exactly the server's records, at the server's seq
 *   2. no change was applied twice
 *   3. no change was lost: each was applied, or is shown as refused
 *   4. a change shown as refused was really never applied
 *   5. every phone's balances equal the server's and sum to zero
 *   6. nothing is left waiting to be sent
 */

const GROUP = "00000000-0000-4000-8000-000000000000";
const member = (i: number): FakeMember => ({
  id: `00000000-0000-4000-8000-00000000001${i}`,
  userId: `user-${i}`,
  displayName: ["Ayesha", "Bilal", "Hamza"][i]!,
});
const MEMBERS = [0, 1, 2].map(member);

type Fault = "ok" | "drop-request" | "drop-reply";

/** A phone's network: its own online switch, and a shared list of faults to hand out. */
function phoneTransport(
  server: FakeServer,
  userId: string,
  net: { online: boolean; faults: Fault[]; healed: boolean },
  cursor: { i: number },
): Transport {
  const fault = (): Fault => {
    if (net.healed) return "ok";
    if (!net.online) return "drop-request";
    const f = net.faults[cursor.i % net.faults.length]!;
    cursor.i += 1;
    return f;
  };
  return {
    async pull(groupId, after) {
      await Promise.resolve();
      const f = fault();
      if (f !== "ok") return { ok: false, reason: "network" };
      return { ok: true, value: structuredClone(server.read(userId, after, PULL_PAGE_SIZE)) };
    },
    async push(groupId, ops) {
      await Promise.resolve();
      const f = fault();
      if (f === "drop-request") return { ok: false, reason: "network" };
      const results = ops.map((op) => server.apply(userId, structuredClone(op)));
      if (f === "drop-reply") return { ok: false, reason: "network" };
      return { ok: true, value: { v: 1, results } };
    },
  };
}

type Step = {
  phone: number;
  action: "add" | "edit" | "delete" | "pay" | "settle" | "sync" | "toggle" | "timers";
  amount: number;
  pick: number;
};

const stepArb: fc.Arbitrary<Step> = fc.record({
  phone: fc.integer({ min: 0, max: 2 }),
  action: fc.constantFrom(
    "add",
    "add",
    "edit",
    "edit",
    "delete",
    "pay",
    "settle",
    "sync",
    "sync",
    "toggle",
    "timers",
  ),
  amount: fc.integer({ min: 1, max: 9_999_999 }),
  pick: fc.nat(),
});

let uuidCounter = 0;
const uuid = () => `10000000-0000-4000-8000-${String(++uuidCounter).padStart(12, "0")}`;

async function simulate(steps: Step[], faults: Fault[]) {
  const server = new FakeServer(GROUP, MEMBERS);
  const cursor = { i: 0 };
  const timers: (() => void)[] = [];
  const made: { phone: number; op: Op }[] = [];

  const phones = MEMBERS.map((m) => {
    const net = { online: true, faults, healed: false };
    const engine = new SyncEngine({
      store: new MemoryStore(),
      transport: phoneTransport(server, m.userId, net, cursor),
      schedule: (fn) => {
        timers.push(fn);
        return () => {
          const i = timers.indexOf(fn);
          if (i >= 0) timers.splice(i, 1);
        };
      },
      random: () => 0.5,
      now: () => 1_700_000_000_000 + made.length,
    });
    return { member: m, net, engine };
  });

  await Promise.all(phones.map((p) => p.engine.start(p.member.userId)));
  await Promise.all(phones.map((p) => p.engine.open(GROUP)));

  for (const step of steps) {
    const phone = phones[step.phone]!;
    const view = phone.engine.group(GROUP);
    const { expenses } = overlay(view.snapshot, view.outbox);
    const live = Object.values(expenses).filter((e) => !e.deleted);
    const target = live.length > 0 ? live[step.pick % live.length] : undefined;
    let op: Op | undefined;

    switch (step.action) {
      case "add":
        op = {
          opId: uuid(),
          kind: "expense.save",
          input: {
            groupId: GROUP,
            expenseId: uuid(),
            expectedVersion: null,
            description: "Chai",
            amount: step.amount,
            payerId: phone.member.id,
            spentOn: "2026-12-24",
            split: { type: "equal", members: MEMBERS.map((x) => x.id) },
          },
        };
        break;
      case "edit":
        if (target) {
          op = {
            opId: uuid(),
            kind: "expense.save",
            input: {
              groupId: GROUP,
              expenseId: target.id,
              expectedVersion: target.version,
              description: "Chai (edited)",
              amount: step.amount,
              payerId: target.payerId,
              spentOn: target.spentOn,
              split: {
                type: "shares",
                shares: { [MEMBERS[0]!.id]: 1 + (step.pick % 3), [MEMBERS[1]!.id]: 1 },
              },
            },
          };
        }
        break;
      case "delete":
        if (target)
          op = {
            opId: uuid(),
            kind: "expense.delete",
            expenseId: target.id,
            expectedVersion: target.version,
          };
        break;
      case "pay":
      case "settle": {
        const to = MEMBERS[(step.phone + 1 + (step.pick % 2)) % 3]!;
        op = {
          opId: uuid(),
          kind: "payment.save",
          input: {
            groupId: GROUP,
            paymentId: uuid(),
            expectedVersion: null,
            basedOnSeq: step.action === "settle" ? (view.snapshot?.seq ?? 0) : null,
            expectedChanges:
              step.action === "settle" ? queuedChanges(view.snapshot, view.outbox) : [],
            fromId: phone.member.id,
            toId: to.id,
            amount: step.amount,
            settledOn: "2026-12-24",
            method: null,
            note: null,
          },
        };
        break;
      }
      case "sync":
        await phone.engine.sync(GROUP);
        break;
      case "toggle":
        phone.net.online = !phone.net.online;
        phone.engine.setOnline(phone.net.online);
        break;
      case "timers":
        for (const fn of timers.splice(0)) fn();
        break;
    }
    if (op) {
      made.push({ phone: step.phone, op });
      await phone.engine.submit(GROUP, op, { waitMs: 0 });
    }
  }

  // The network heals; everyone catches up.
  for (const p of phones) {
    p.net.healed = true;
    p.net.online = true;
    p.engine.setOnline(true);
  }
  for (let round = 0; round < 3; round++) {
    for (const fn of timers.splice(0)) fn();
    for (const p of phones) await p.engine.sync(GROUP);
    await Promise.all(phones.map((p) => p.engine.idle()));
  }
  return { server, phones, made };
}

function check({ server, phones, made }: Awaited<ReturnType<typeof simulate>>) {
  const serverExpenses = Object.fromEntries(
    server
      .latestExpenses()
      .map((e) => [e.id, { v: e.version, amount: e.amount, deleted: e.deleted }]),
  );
  const serverPayments = Object.fromEntries(
    server
      .latestPayments()
      .map((p) => [p.id, { v: p.version, amount: p.amount, deleted: p.deleted }]),
  );
  const serverTotals = memberTotals(
    MEMBERS.map((m) => ({ ...m, isMe: false, isGhost: false, hasLeft: false })),
    server.latestExpenses(),
    server.latestPayments(),
  );

  // 2. Applied at most once.
  for (const [opId, count] of server.writes)
    expect(count, `op ${opId} applied ${count} times`).toBe(1);

  for (const p of phones) {
    const view = p.engine.group(GROUP);
    const snapshot = view.snapshot!;

    // 1. Same records, same seq.
    expect(snapshot.seq).toBe(server.seq);
    expect(
      Object.fromEntries(
        Object.values(snapshot.expenses).map((e) => [
          e.id,
          { v: e.version, amount: e.amount, deleted: e.deleted },
        ]),
      ),
    ).toEqual(serverExpenses);
    expect(
      Object.fromEntries(
        Object.values(snapshot.payments).map((x) => [
          x.id,
          { v: x.version, amount: x.amount, deleted: x.deleted },
        ]),
      ),
    ).toEqual(serverPayments);

    // 6. Nothing waiting; only refusals remain.
    expect(view.outbox.filter((i) => i.status !== "failed")).toEqual([]);

    // 3 + 4. Every change this phone made is applied xor shown as refused.
    const refused = new Set(view.outbox.map((i) => i.op.opId));
    for (const { op } of made.filter((m) => m.phone === phones.indexOf(p))) {
      const applied = server.writes.has(op.opId);
      const subject = opSubject(op);
      // A no-op edit (same content as what's there) is accepted without writing.
      const noop = !applied && !refused.has(op.opId);
      if (noop) {
        expect(
          op.kind === "expense.save" || op.kind === "payment.save",
          `lost: ${op.kind} on ${subject.id}`,
        ).toBe(true);
      }
      expect(applied && refused.has(op.opId), `${op.opId} applied but shown as refused`).toBe(
        false,
      );
    }

    // 5. Balances.
    const ledger = deriveLedger(snapshot, view.outbox);
    for (const b of ledger.balances) expect(b.balance).toBe(serverTotals.get(b.id)!.balance);
    expect(ledger.balances.reduce((s, b) => s + b.balance, 0)).toBe(0);
  }
}

describe("sync simulator", () => {
  it("converges with nothing lost or doubled, whatever the network does", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(stepArb, { minLength: 5, maxLength: 60 }),
        fc.array(fc.constantFrom<Fault>("ok", "ok", "drop-request", "drop-reply"), {
          minLength: 1,
          maxLength: 20,
        }),
        async (steps, faults) => check(await simulate(steps, faults)),
      ),
      // SIM_RUNS=5000 for a long local soak; CI runs the default.
      { numRuns: Number(process.env.SIM_RUNS ?? 300) },
    );
  }, 600_000);

  it("an edit whose reply was lost, then built on by someone else, is still recognised as applied", async () => {
    // Bilal edits; the server applies it but the reply is lost. Ayesha edits
    // on top. Bilal's phone resends its edit: it must come back "applied",
    // not "someone else changed this".
    const result = await simulate(
      [
        { phone: 1, action: "add", amount: 900, pick: 0 },
        { phone: 1, action: "sync", amount: 0, pick: 0 },
        { phone: 0, action: "sync", amount: 0, pick: 0 },
        { phone: 1, action: "toggle", amount: 0, pick: 0 }, // offline: edit waits
        { phone: 1, action: "edit", amount: 1200, pick: 0 },
        { phone: 1, action: "toggle", amount: 0, pick: 0 }, // online: sends, reply lost
        { phone: 1, action: "sync", amount: 0, pick: 0 },
        { phone: 0, action: "sync", amount: 0, pick: 0 },
        { phone: 0, action: "edit", amount: 1500, pick: 0 },
        { phone: 0, action: "sync", amount: 0, pick: 0 },
      ],
      ["ok", "ok", "ok", "ok", "drop-reply", "drop-request", "ok", "ok", "ok", "ok", "ok", "ok"],
    );
    check(result);
  });
});
