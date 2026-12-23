import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { suggestPayments } from "../../src/domain/settle";
import { asUser, call, closePools, createUser, owner, seedGroup, sqlState } from "./db-helpers";

/**
 * M4 "done when": payments are ledger history (append-only, even for the
 * owner), recording is idempotent, balances include them and still sum to
 * zero, and recording every suggestion settles the group exactly.
 */

afterAll(closePools);

type Group = Awaited<ReturnType<typeof seedGroup>>;

function record(
  userId: string,
  groupId: string,
  from: string,
  to: string,
  amount: number,
  options: {
    id?: string;
    method?: string | null;
    note?: string | null;
    day?: string;
    /** Recorded from a suggestion worked out at this seq. Omitted: no check. */
    basedOnSeq?: number;
  } = {},
) {
  return call<string>(
    userId,
    "record_payment",
    options.id ?? randomUUID(),
    groupId,
    from,
    to,
    amount,
    options.day ?? "2026-12-21",
    options.method ?? null,
    options.note ?? null,
    ...(options.basedOnSeq === undefined ? [] : [options.basedOnSeq]),
  );
}

/** The seq of the group's last ledger event, as the app reads it. */
async function ledgerSeq(userId: string, groupId: string) {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ seq: string }>(
      "select coalesce(max(seq), 0) as seq from ledger_events where group_id = $1",
      [groupId],
    );
    return Number(rows[0]!.seq);
  });
}

function addEqualExpense(g: Group, payer: string, amount: number, members: string[]) {
  // Equal split of an amount divisible by the head count: no leftover paisa.
  const each = amount / members.length;
  const sorted = [...members].sort();
  return call(
    g.admin,
    "add_expense",
    randomUUID(),
    g.groupId,
    "Dinner",
    amount,
    payer,
    "equal",
    "2026-12-20",
    sorted,
    sorted.map(() => each),
    sorted.map(() => 1),
  );
}

async function balances(userId: string, groupId: string) {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ member_id: string; balance: string }>(
      "select member_id, balance from app.group_balances($1)",
      [groupId],
    );
    return Object.fromEntries(rows.map((r) => [r.member_id, Number(r.balance)]));
  });
}

async function count(sql: string, ...params: unknown[]) {
  const { rows } = await owner.query<{ n: number }>(`select (${sql})::int as n`, params);
  return rows[0]!.n;
}

async function asOwner(
  fn: (q: (sql: string, params?: unknown[]) => Promise<unknown>) => Promise<void>,
) {
  const client = await owner.connect();
  try {
    await client.query("begin");
    await fn((sql, params) => client.query(sql, params));
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** A group where Ayesha paid Rs 900 for all three. */
async function groupWithDebts() {
  const g = await seedGroup();
  const everyone = [g.adminMemberId, g.memberMemberId, g.ghostId];
  await addEqualExpense(g, g.adminMemberId, 90_000, everyone);
  return g;
}

describe("recording payments", () => {
  it("moves balances toward zero and keeps them summing to zero", async () => {
    const g = await groupWithDebts();
    await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 20_000, {
      method: "jazzcash",
      note: "Part one",
    });
    const b = await balances(g.member, g.groupId);
    expect(b).toEqual({
      [g.adminMemberId]: 40_000,
      [g.memberMemberId]: -10_000,
      [g.ghostId]: -30_000,
    });
  });

  it("settles the group exactly when every suggestion is recorded", async () => {
    const g = await seedGroup();
    const zara = await call<string>(g.admin, "add_ghost_member", g.groupId, "Zara");
    const people = [g.adminMemberId, g.memberMemberId, g.ghostId, zara];
    await addEqualExpense(g, g.adminMemberId, 120_000, people);
    await addEqualExpense(g, g.memberMemberId, 40_000, [g.memberMemberId, zara]);
    await addEqualExpense(g, zara, 30_000, [g.ghostId, zara, g.adminMemberId]);

    const before = await balances(g.admin, g.groupId);
    const suggestions = suggestPayments(before);
    expect(suggestions.length).toBeLessThanOrEqual(3);
    for (const p of suggestions) {
      // Ghosts can't record; anyone in the group can record for them.
      await record(g.member, g.groupId, p.from, p.to, p.amount);
    }
    expect(Object.values(await balances(g.admin, g.groupId))).toEqual([0, 0, 0, 0]);
  });

  it("refuses a payment to yourself, outside the group, or with someone who left", async () => {
    const g = await groupWithDebts();
    const other = await seedGroup();
    expect(await sqlState(record(g.admin, g.groupId, g.adminMemberId, g.adminMemberId, 100))).toBe(
      "HA422",
    );
    expect(
      await sqlState(record(g.admin, g.groupId, g.memberMemberId, other.adminMemberId, 100)),
    ).toBe("HA422");
    expect(await sqlState(record(g.admin, g.groupId, g.memberMemberId, g.adminMemberId, 0))).toBe(
      "HA422",
    );
    expect(
      await sqlState(
        record(g.admin, g.groupId, g.memberMemberId, g.adminMemberId, 100, { method: "bitcoin" }),
      ),
    ).toBe("HA422");
    await call(g.admin, "remove_member", g.memberMemberId);
    expect(await sqlState(record(g.admin, g.groupId, g.memberMemberId, g.adminMemberId, 100))).toBe(
      "HA422",
    );
  });
});

describe("double submit", () => {
  it("makes one payment for repeated and racing identical requests", async () => {
    const g = await groupWithDebts();
    const id = randomUUID();
    const send = () =>
      record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 30_000, { id });
    await send();
    const results = await Promise.all(Array.from({ length: 5 }, send));
    expect(results).toEqual(Array(5).fill(id));
    expect(
      await count("select count(*) from settlement_versions where settlement_id = $1", id),
    ).toBe(1);
    expect((await balances(g.admin, g.groupId))[g.memberMemberId]).toBe(0);
  });

  it("refuses a reused id with different content", async () => {
    const g = await groupWithDebts();
    const id = randomUUID();
    await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100, { id });
    expect(
      await sqlState(record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 200, { id })),
    ).toBe("HA409");
  });
});

describe("recording a suggestion that is out of date", () => {
  it("makes one payment when two people record the same suggestion at once", async () => {
    const g = await groupWithDebts();
    const seq = await ledgerSeq(g.member, g.groupId);
    // Ayesha and Bilal both tap Record on "Bilal pays Ayesha Rs 300", each
    // with their own form (so their own payment id).
    const results = await Promise.allSettled(
      [g.admin, g.member].map((user) =>
        record(user, g.groupId, g.memberMemberId, g.adminMemberId, 30_000, { basedOnSeq: seq }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected");
    expect((refused?.reason as { code?: string }).code).toBe("HA412");
    expect(await count("select count(*) from settlements where group_id = $1", g.groupId)).toBe(1);
    expect((await balances(g.admin, g.groupId))[g.memberMemberId]).toBe(0);
  });

  it("refuses after any ledger write, and accepts the fresh seq", async () => {
    const g = await groupWithDebts();
    const seq = await ledgerSeq(g.member, g.groupId);
    await addEqualExpense(g, g.memberMemberId, 20_000, [g.adminMemberId, g.memberMemberId]);
    const pay = (basedOnSeq: number) =>
      record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100, { basedOnSeq });
    expect(await sqlState(pay(seq))).toBe("HA412");
    expect(await count("select count(*) from settlements where group_id = $1", g.groupId)).toBe(0);
    await expect(pay(await ledgerSeq(g.member, g.groupId))).resolves.toBeTypeOf("string");
  });

  it("skips the check for a payment not started from a suggestion", async () => {
    const g = await groupWithDebts();
    await addEqualExpense(g, g.memberMemberId, 20_000, [g.adminMemberId, g.memberMemberId]);
    await expect(
      record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100),
    ).resolves.toBeTypeOf("string");
  });

  it("still answers a retry of a recorded suggestion with its id", async () => {
    const g = await groupWithDebts();
    const id = randomUUID();
    const seq = await ledgerSeq(g.member, g.groupId);
    const send = () =>
      record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 30_000, {
        id,
        basedOnSeq: seq,
      });
    await send();
    // Its own event moved the seq on; the retry is recognised before the check.
    await expect(send()).resolves.toBe(id);
    expect(await count("select count(*) from settlements where id = $1", id)).toBe(1);
  });
});

describe("editing and deleting payments", () => {
  it("revises with history, refuses stale edits, recognises retries", async () => {
    const g = await groupWithDebts();
    const id = await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 10_000);
    const revise = (userId: string, expected: number, amount: number) =>
      call(
        userId,
        "revise_payment",
        id,
        expected,
        g.memberMemberId,
        g.adminMemberId,
        amount,
        "2026-12-21",
        null,
        null,
      );

    expect(await revise(g.admin, 1, 30_000)).toBe(2);
    expect(await revise(g.admin, 1, 30_000)).toBe(2); // retry
    expect(await sqlState(revise(g.member, 1, 5_000))).toBe("HA409"); // stale
    expect((await balances(g.admin, g.groupId))[g.memberMemberId]).toBe(0);
    expect(
      await count("select count(*) from settlement_versions where settlement_id = $1", id),
    ).toBe(2);
  });

  it("deletes as a new version and drops the payment from balances", async () => {
    const g = await groupWithDebts();
    const id = await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 30_000);
    expect(await call(g.admin, "delete_payment", id, 1)).toBe(2);
    expect(await call(g.admin, "delete_payment", id, 1)).toBe(2); // retry
    expect(await sqlState(call(g.member, "delete_payment", id, 2))).toBe("HA409");
    expect((await balances(g.admin, g.groupId))[g.memberMemberId]).toBe(-30_000);
  });

  it("gives outsiders nothing to read or change", async () => {
    const g = await groupWithDebts();
    const id = await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100);
    const stranger = await createUser("Stranger");
    expect(await sqlState(call(stranger, "delete_payment", id, 1))).toBe("HA404");
    for (const table of ["settlements", "settlement_versions"]) {
      const rows = await asUser(stranger, (db) => db.query(`select * from ${table}`));
      expect(rows.rowCount, table).toBe(0);
    }
  });
});

describe("integrity when the app is bypassed", () => {
  it("gives the app role no direct writes", async () => {
    const g = await seedGroup();
    for (const table of ["settlements", "settlement_versions"]) {
      for (const sql of [
        `insert into ${table} default values`,
        `update ${table} set group_id = group_id`,
        `delete from ${table}`,
      ]) {
        expect(await sqlState(asUser(g.admin, (db) => db.query(sql))), sql).toBe("42501");
      }
    }
  });

  it("refuses UPDATE, DELETE and TRUNCATE of payment history, even for the owner", async () => {
    const g = await groupWithDebts();
    const id = await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100);
    for (const sql of [
      `update settlement_versions set amount = 1 where settlement_id = '${id}'`,
      `delete from settlement_versions where settlement_id = '${id}'`,
      `delete from settlements where id = '${id}'`,
      "truncate settlement_versions cascade",
    ]) {
      expect(await sqlState(owner.query(sql)), sql).toBe("HA409");
    }
  });

  it("fails at COMMIT for a hand-written payment without a ledger event", async () => {
    const g = await groupWithDebts();
    const id = randomUUID();
    const attempt = asOwner(async (q) => {
      await q("insert into settlements (id, group_id) values ($1, $2)", [id, g.groupId]);
      await q(
        `insert into settlement_versions (settlement_id, version, group_id, from_member_id,
           to_member_id, amount, settled_on, author_member_id)
         values ($1, 1, $2, $3, $4, 100, '2026-12-21', $3)`,
        [id, g.groupId, g.memberMemberId, g.adminMemberId],
      );
    });
    expect(await sqlState(attempt)).toBe("HA422");
  });

  it("keeps each event pointing at exactly one thing of the right kind", async () => {
    const g = await groupWithDebts();
    const id = await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100);
    const { rows } = await owner.query<{ expense_id: string }>(
      "select expense_id from ledger_events where group_id = $1 and expense_id is not null limit 1",
      [g.groupId],
    );
    // Both an expense and a settlement.
    expect(
      await sqlState(
        owner.query(
          `insert into ledger_events (group_id, seq, kind, expense_id, settlement_id, version, actor_member_id)
           values ($1, 0, 'settlement.revised', $2, $3, 1, $4)`,
          [g.groupId, rows[0]!.expense_id, id, g.adminMemberId],
        ),
      ),
    ).toBe("23514");
    // A settlement kind pointing at an expense.
    expect(
      await sqlState(
        owner.query(
          `insert into ledger_events (group_id, seq, kind, expense_id, version, actor_member_id)
           values ($1, 0, 'settlement.revised', $2, 1, $3)`,
          [g.groupId, rows[0]!.expense_id, g.adminMemberId],
        ),
      ),
    ).toBe("23514");
  });

  it("numbers expenses and payments in one gapless sequence", async () => {
    const g = await groupWithDebts();
    await record(g.member, g.groupId, g.memberMemberId, g.adminMemberId, 100);
    await addEqualExpense(g, g.memberMemberId, 300, [g.adminMemberId, g.memberMemberId, g.ghostId]);
    await record(g.admin, g.groupId, g.ghostId, g.adminMemberId, 100);
    const { rows } = await owner.query<{ seq: string; kind: string }>(
      "select seq, kind from ledger_events where group_id = $1 order by seq",
      [g.groupId],
    );
    expect(rows.map((r) => [Number(r.seq), r.kind])).toEqual([
      [1, "expense.created"],
      [2, "settlement.recorded"],
      [3, "expense.created"],
      [4, "settlement.recorded"],
    ]);
  });
});
