import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { applyOp, readChanges, refusal, type Exec } from "../../src/server/sync-store";
import type { Op, OpResult, PullPage } from "../../src/sync/protocol";
import { applyPage, deriveLedger, type GroupSnapshot } from "../../src/sync/state";
import { asUser, call, closePools, owner, seedGroup } from "./db-helpers";

/**
 * M6, server half (ADR 0012): the pull feed and the push of queued changes,
 * run through the same functions the route handler uses, as the real app
 * role, against a real Postgres.
 */

afterAll(closePools);

type Group = Awaited<ReturnType<typeof seedGroup>>;

/** Run fn as the user, exactly as withUser does, with a Drizzle handle. */
function asUserDb<T>(userId: string, fn: (db: Exec) => Promise<T>): Promise<T> {
  return asUser(userId, (client) => fn(drizzle({ client })));
}

/** Push one op the way the route does: its own transaction, refusals as results. */
async function push(userId: string, groupId: string, op: Op): Promise<OpResult> {
  try {
    await asUserDb(userId, (db) => applyOp(db, groupId, op));
    return { opId: op.opId, status: "ok" };
  } catch (error) {
    const refused = refusal(op.opId, error);
    if (!refused) throw error;
    return refused;
  }
}

function saveExpense(
  g: Group,
  options: {
    id?: string;
    expectedVersion?: number | null;
    amount?: number;
    payer?: string;
    description?: string;
    members?: string[];
  } = {},
): Op {
  return {
    opId: randomUUID(),
    kind: "expense.save",
    input: {
      groupId: g.groupId,
      expenseId: options.id ?? randomUUID(),
      expectedVersion: options.expectedVersion ?? null,
      description: options.description ?? "Groceries",
      amount: options.amount ?? 90_000,
      payerId: options.payer ?? g.adminMemberId,
      spentOn: "2026-12-24",
      split: {
        type: "equal",
        members: options.members ?? [g.adminMemberId, g.memberMemberId, g.ghostId],
      },
    },
  };
}

function savePayment(
  g: Group,
  options: {
    id?: string;
    amount?: number;
    basedOnSeq?: number | null;
    expectedChanges?: { id: string; version: number }[];
  } = {},
): Op {
  return {
    opId: randomUUID(),
    kind: "payment.save",
    input: {
      groupId: g.groupId,
      paymentId: options.id ?? randomUUID(),
      expectedVersion: null,
      basedOnSeq: options.basedOnSeq ?? null,
      expectedChanges: options.expectedChanges ?? [],
      fromId: g.memberMemberId,
      toId: g.adminMemberId,
      amount: options.amount ?? 10_000,
      settledOn: "2026-12-24",
      method: "jazzcash",
      note: null,
    },
  };
}

/** Pull everything after `after`, `limit` events a page, the way a device does. */
async function pullAll(
  userId: string,
  groupId: string,
  limit: number,
  start: GroupSnapshot | null = null,
) {
  let snapshot = start;
  const pages: PullPage[] = [];
  for (;;) {
    const page = await asUserDb(userId, (db) =>
      readChanges(db, userId, groupId, snapshot?.seq ?? 0, limit),
    );
    if (!page) throw new Error("no access");
    pages.push(page);
    snapshot = applyPage(snapshot, groupId, page);
    if (!page.more) return { snapshot, pages };
  }
}

async function serverBalances(userId: string, groupId: string) {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ member_id: string; balance: string }>(
      "select member_id, balance from app.group_balances($1)",
      [groupId],
    );
    return Object.fromEntries(rows.map((r) => [r.member_id, Number(r.balance)]));
  });
}

async function serverSeq(groupId: string) {
  const { rows } = await owner.query<{ seq: string }>(
    "select coalesce(max(seq), 0) as seq from ledger_events where group_id = $1",
    [groupId],
  );
  return Number(rows[0]!.seq);
}

describe("pull", () => {
  it("pages through every change and ends with the server's balances and seq", async () => {
    const g = await seedGroup();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const op = saveExpense(g, {
        amount: 10_001 + i * 333,
        payer: i % 2 ? g.memberMemberId : g.adminMemberId,
      });
      ids.push((op as Extract<Op, { kind: "expense.save" }>).input.expenseId);
      expect((await push(g.admin, g.groupId, op)).status).toBe("ok");
    }
    await push(
      g.member,
      g.groupId,
      saveExpense(g, { id: ids[0]!, expectedVersion: 1, amount: 12_345 }),
    );
    await push(g.member, g.groupId, {
      opId: randomUUID(),
      kind: "expense.delete",
      expenseId: ids[1]!,
      expectedVersion: 1,
    });
    await push(g.member, g.groupId, savePayment(g, { amount: 4_321 }));

    const { snapshot, pages } = await pullAll(g.member, g.groupId, 3);
    expect(pages.length).toBe(4); // 10 events, 3 a page
    expect(snapshot!.seq).toBe(await serverSeq(g.groupId));
    expect(snapshot!.expenses[ids[0]!]!.version).toBe(2);
    expect(snapshot!.expenses[ids[1]!]!.deleted).toBe(true);

    const device = deriveLedger(snapshot!, []);
    const server = await serverBalances(g.member, g.groupId);
    for (const b of device.balances) expect(b.balance).toBe(server[b.id]);
    expect(device.expenses).toHaveLength(6);
    expect(device.payments).toHaveLength(1);
  });

  it("returns only what's new after the cursor, and nothing at the head", async () => {
    const g = await seedGroup();
    await push(g.admin, g.groupId, saveExpense(g));
    const first = await pullAll(g.admin, g.groupId, 100);
    const empty = await pullAll(g.admin, g.groupId, 100, first.snapshot);
    expect(empty.pages[0]!.expenses).toEqual([]);
    expect(empty.pages[0]!.seq).toBe(first.snapshot!.seq);

    await push(g.member, g.groupId, savePayment(g));
    const next = await pullAll(g.admin, g.groupId, 100, first.snapshot);
    expect(next.pages[0]!.payments).toHaveLength(1);
    expect(next.pages[0]!.expenses).toEqual([]);
  });

  it("can send a record newer than the page, and the device still ends right", async () => {
    const g = await seedGroup();
    const op = saveExpense(g);
    const id = (op as Extract<Op, { kind: "expense.save" }>).input.expenseId;
    await push(g.admin, g.groupId, op);
    await push(g.admin, g.groupId, saveExpense(g, { id, expectedVersion: 1, amount: 33_333 }));

    // Page 1 covers only event 1 but carries version 2, the latest.
    const page = await asUserDb(g.admin, (db) => readChanges(db, g.admin, g.groupId, 0, 1));
    expect(page!.seq).toBe(1);
    expect(page!.expenses[0]!.version).toBe(2);
    const { snapshot } = await pullAll(g.admin, g.groupId, 1);
    expect(snapshot!.expenses[id]!.amount).toBe(33_333);
  });

  it("gives outsiders and removed members nothing", async () => {
    const g = await seedGroup();
    await push(g.admin, g.groupId, saveExpense(g));
    const outsider = (await seedGroup()).admin;
    expect(
      await asUserDb(outsider, (db) => readChanges(db, outsider, g.groupId, 0, 100)),
    ).toBeNull();

    await call(g.admin, "remove_member", g.memberMemberId);
    expect(
      await asUserDb(g.member, (db) => readChanges(db, g.member, g.groupId, 0, 100)),
    ).toBeNull();
  });
});

describe("push", () => {
  it("makes one expense when the same op arrives twice", async () => {
    const g = await seedGroup();
    const op = saveExpense(g);
    expect(await push(g.admin, g.groupId, op)).toEqual({ opId: op.opId, status: "ok" });
    expect(await push(g.admin, g.groupId, op)).toEqual({ opId: op.opId, status: "ok" });
    const { snapshot } = await pullAll(g.admin, g.groupId, 100);
    expect(Object.keys(snapshot!.expenses)).toHaveLength(1);
    expect(snapshot!.seq).toBe(1);
  });

  it("first edit wins: a second edit from the same version is refused as a conflict", async () => {
    const g = await seedGroup();
    const add = saveExpense(g);
    const id = (add as Extract<Op, { kind: "expense.save" }>).input.expenseId;
    await push(g.admin, g.groupId, add);

    const ayesha = await push(
      g.admin,
      g.groupId,
      saveExpense(g, { id, expectedVersion: 1, amount: 60_000 }),
    );
    const bilal = await push(
      g.member,
      g.groupId,
      saveExpense(g, { id, expectedVersion: 1, amount: 75_000 }),
    );
    expect(ayesha.status).toBe("ok");
    expect(bilal).toMatchObject({ status: "rejected", kind: "conflict" });

    const { snapshot } = await pullAll(g.member, g.groupId, 100);
    expect(snapshot!.expenses[id]).toMatchObject({ version: 2, amount: 60_000 });
  });

  it("recognises a resent edit as done even after someone edited on top (found by the simulator)", async () => {
    const g = await seedGroup();
    const add = saveExpense(g);
    const id = (add as Extract<Op, { kind: "expense.save" }>).input.expenseId;
    await push(g.admin, g.groupId, add);

    // Bilal's edit lands, but his phone never hears back.
    const bilal = saveExpense(g, { id, expectedVersion: 1, amount: 75_000 });
    expect((await push(g.member, g.groupId, bilal)).status).toBe("ok");
    // Ayesha edits on top of it.
    expect(
      (await push(g.admin, g.groupId, saveExpense(g, { id, expectedVersion: 2, amount: 80_000 })))
        .status,
    ).toBe("ok");
    // Bilal's phone resends: already done, and nothing new is written.
    expect(await push(g.member, g.groupId, bilal)).toEqual({ opId: bilal.opId, status: "ok" });
    const { snapshot } = await pullAll(g.member, g.groupId, 100);
    expect(snapshot!.expenses[id]).toMatchObject({ version: 3, amount: 80_000 });
    expect(snapshot!.seq).toBe(3);

    // Someone else's identical edit from v1 is still a conflict: only your own retry counts.
    const copycat = saveExpense(g, { id, expectedVersion: 1, amount: 75_000 });
    expect(await push(g.admin, g.groupId, copycat)).toMatchObject({
      status: "rejected",
      kind: "conflict",
    });
  });

  it("recognises a resent payment edit the same way", async () => {
    const g = await seedGroup();
    const record = savePayment(g, { amount: 5_000 });
    const id = (record as Extract<Op, { kind: "payment.save" }>).input.paymentId;
    await push(g.member, g.groupId, record);
    const revise = (amount: number, expectedVersion: number): Op => {
      const base = savePayment(g, { id, amount });
      const input = (base as Extract<Op, { kind: "payment.save" }>).input;
      return { ...base, kind: "payment.save", input: { ...input, expectedVersion } };
    };
    const mine = revise(6_000, 1);
    expect((await push(g.member, g.groupId, mine)).status).toBe("ok");
    expect((await push(g.admin, g.groupId, revise(7_000, 2))).status).toBe("ok");
    expect((await push(g.member, g.groupId, mine)).status).toBe("ok");
    const { snapshot } = await pullAll(g.member, g.groupId, 100);
    expect(snapshot!.payments[id]).toMatchObject({ version: 3, amount: 7_000 });
  });

  it("refuses a delete of an expense someone changed first", async () => {
    const g = await seedGroup();
    const add = saveExpense(g);
    const id = (add as Extract<Op, { kind: "expense.save" }>).input.expenseId;
    await push(g.admin, g.groupId, add);
    await push(g.admin, g.groupId, saveExpense(g, { id, expectedVersion: 1, amount: 1_000 }));
    const result = await push(g.member, g.groupId, {
      opId: randomUUID(),
      kind: "expense.delete",
      expenseId: id,
      expectedVersion: 1,
    });
    expect(result).toMatchObject({ status: "rejected", kind: "conflict" });
  });

  it("refuses an offline payment from out-of-date suggestions, and accepts its retry once recorded", async () => {
    const g = await seedGroup();
    await push(g.admin, g.groupId, saveExpense(g));
    const seq = await serverSeq(g.groupId);

    const recorded = savePayment(g, { basedOnSeq: seq, amount: 30_000 });
    expect((await push(g.member, g.groupId, recorded)).status).toBe("ok");
    // Same suggestion, recorded on another phone while offline.
    const duplicate = savePayment(g, { basedOnSeq: seq, amount: 30_000 });
    expect(await push(g.admin, g.groupId, duplicate)).toMatchObject({
      status: "rejected",
      kind: "stale",
    });
    // The first phone resending its own payment is fine.
    expect((await push(g.member, g.groupId, recorded)).status).toBe("ok");
  });

  it("doesn't count the device's own queued changes as staleness, but still counts anyone else's", async () => {
    const g = await seedGroup();
    await push(g.admin, g.groupId, saveExpense(g));
    const seq = await serverSeq(g.groupId);

    // Offline, Bilal adds an expense, then records a suggestion that counted it.
    const own = saveExpense(g, { payer: g.memberMemberId, amount: 30_000 });
    const ownId = (own as Extract<Op, { kind: "expense.save" }>).input.expenseId;
    const payment = savePayment(g, {
      basedOnSeq: seq,
      expectedChanges: [{ id: ownId, version: 1 }],
    });
    expect((await push(g.member, g.groupId, own)).status).toBe("ok");
    expect((await push(g.member, g.groupId, payment)).status).toBe("ok");

    // Same again, but Ayesha changed something meanwhile: refused.
    const seq2 = await serverSeq(g.groupId);
    const own2 = saveExpense(g, { payer: g.memberMemberId, amount: 1_000 });
    const own2Id = (own2 as Extract<Op, { kind: "expense.save" }>).input.expenseId;
    await push(g.member, g.groupId, own2);
    await push(g.admin, g.groupId, saveExpense(g, { amount: 2_000 }));
    const late = savePayment(g, {
      basedOnSeq: seq2,
      expectedChanges: [{ id: own2Id, version: 1 }],
    });
    expect(await push(g.member, g.groupId, late)).toMatchObject({
      status: "rejected",
      kind: "stale",
    });
  });

  it("refuses an op for another group, and edits of records it can't find", async () => {
    const g = await seedGroup();
    const other = await seedGroup();
    const foreign = saveExpense(other, { payer: other.adminMemberId });
    expect(await push(g.admin, g.groupId, foreign)).toMatchObject({
      status: "rejected",
      kind: "invalid",
    });
    const missing = saveExpense(g, { expectedVersion: 1 });
    expect(await push(g.admin, g.groupId, missing)).toMatchObject({
      status: "rejected",
      kind: "not_found",
    });
  });

  it("refuses changes from someone who was removed", async () => {
    const g = await seedGroup();
    await call(g.admin, "remove_member", g.memberMemberId);
    const result = await push(g.member, g.groupId, saveExpense(g, { payer: g.adminMemberId }));
    expect(result.status).toBe("rejected");
  });
});

describe("device and server agree", () => {
  it("after any mix of adds, edits, deletes and payments from two people", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            who: fc.constantFrom("admin", "member"),
            action: fc.constantFrom("add", "edit", "delete", "pay"),
            amount: fc.integer({ min: 1, max: 5_000_000 }),
            pick: fc.nat(),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        fc.integer({ min: 1, max: 5 }),
        async (actions, pageSize) => {
          const g = await seedGroup();
          const live: { id: string; version: number }[] = [];
          for (const a of actions) {
            const user = a.who === "admin" ? g.admin : g.member;
            const target = live.length > 0 ? live[a.pick % live.length] : undefined;
            if (a.action === "add" || !target) {
              const op = saveExpense(g, { amount: a.amount });
              const id = (op as Extract<Op, { kind: "expense.save" }>).input.expenseId;
              if ((await push(user, g.groupId, op)).status === "ok") live.push({ id, version: 1 });
            } else if (a.action === "edit") {
              const op = saveExpense(g, {
                id: target.id,
                expectedVersion: target.version,
                amount: a.amount,
              });
              if ((await push(user, g.groupId, op)).status === "ok") target.version++;
            } else if (a.action === "delete") {
              const op: Op = {
                opId: randomUUID(),
                kind: "expense.delete",
                expenseId: target.id,
                expectedVersion: target.version,
              };
              if ((await push(user, g.groupId, op)).status === "ok")
                live.splice(live.indexOf(target), 1);
            } else {
              await push(user, g.groupId, savePayment(g, { amount: a.amount }));
            }
          }
          const { snapshot } = await pullAll(g.member, g.groupId, pageSize);
          const device = deriveLedger(snapshot!, []);
          const server = await serverBalances(g.member, g.groupId);
          expect(
            Object.fromEntries(
              snapshot!.members.map((m) => [
                m.id,
                device.balances.find((b) => b.id === m.id)?.balance ?? 0,
              ]),
            ),
          ).toEqual(server);
          expect(device.balances.reduce((s, b) => s + b.balance, 0)).toBe(0);
          expect(snapshot!.seq).toBe(await serverSeq(g.groupId));
        },
      ),
      { numRuns: 12 },
    );
  });
});
