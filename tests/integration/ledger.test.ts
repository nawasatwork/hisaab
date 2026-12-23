import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { computeSplit, type SplitSpec } from "../../src/domain/splits";
import {
  app,
  asUser,
  call,
  closePools,
  createUser,
  owner,
  seedGroup,
  sqlState,
} from "./db-helpers";

/**
 * M3 "done when": integrity holds even if the API is bypassed, a double-sent
 * create makes one expense, history is append-only, and balances are derived
 * from the latest versions. Proven as the real roles, including the owner.
 */

afterAll(closePools);

type Expense = {
  id?: string;
  description?: string;
  amount: number;
  payer: string;
  spec: SplitSpec;
  spentOn?: string;
};

/** The arguments add_expense/revise_expense take after their leading ids. */
function contentArgs(e: Expense) {
  const split = computeSplit(e.amount, e.spec);
  const members = Object.keys(split);
  const weights =
    e.spec.type === "exact"
      ? null
      : members.map((m) =>
          e.spec.type === "equal"
            ? 1
            : e.spec.type === "shares"
              ? e.spec.shares[m]!
              : (e.spec as { basisPoints: Record<string, number> }).basisPoints[m]!,
        );
  return [
    e.description ?? "Dinner",
    e.amount,
    e.payer,
    e.spec.type,
    e.spentOn ?? "2026-12-20",
    members,
    members.map((m) => split[m]!),
    weights,
  ] as const;
}

function addExpense(userId: string, groupId: string, e: Expense) {
  return call<string>(userId, "add_expense", e.id ?? randomUUID(), groupId, ...contentArgs(e));
}

/** Raw add_expense arguments, for sending splits the maths would never produce. */
function addRaw(
  userId: string,
  groupId: string,
  payer: string,
  splitType: string,
  members: string[],
  amounts: number[],
  weights: (number | null)[] | null,
  amount = amounts.reduce((s, a) => s + a, 0),
) {
  return call<string>(
    userId,
    "add_expense",
    randomUUID(),
    groupId,
    "Rigged",
    amount,
    payer,
    splitType,
    "2026-12-20",
    members,
    amounts,
    weights,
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

/** Run statements as the OWNER in one transaction: the "bypass the app" path. */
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

describe("adding expenses and deriving balances", () => {
  it("splits Rs 900 three ways and derives balances that sum to zero", async () => {
    const g = await seedGroup();
    const everyone = [g.adminMemberId, g.memberMemberId, g.ghostId];
    await addExpense(g.admin, g.groupId, {
      amount: 90_000,
      payer: g.adminMemberId,
      spec: { type: "equal", members: everyone },
    });
    await addExpense(g.member, g.groupId, {
      amount: 10_000,
      payer: g.memberMemberId,
      spec: { type: "equal", members: everyone },
    });

    const b = await balances(g.member, g.groupId);
    // Rs 100 / 3 = 3333.33…: the extra paisa goes to the lowest member id
    // (ids are random, so derive who that is rather than assume it).
    const lowest = [...everyone].sort()[0];
    const share = (id: string) => (id === lowest ? 3_334 : 3_333);
    expect(b).toEqual({
      [g.adminMemberId]: 90_000 - 30_000 - share(g.adminMemberId),
      [g.memberMemberId]: 10_000 - 30_000 - share(g.memberMemberId),
      [g.ghostId]: -30_000 - share(g.ghostId),
    });
    expect(b[g.adminMemberId]! + b[g.memberMemberId]! + b[g.ghostId]!).toBe(0);
  });

  it("accepts every split type the maths produces", async () => {
    const g = await seedGroup();
    const [a, b, c] = [g.adminMemberId, g.memberMemberId, g.ghostId];
    const specs: SplitSpec[] = [
      { type: "shares", shares: { [a]: 2, [b]: 1, [c]: 1 } },
      { type: "percentages", basisPoints: { [a]: 3333, [b]: 3333, [c]: 3334 } },
      { type: "exact", amounts: { [a]: 1, [b]: 0, [c]: 9_998 } },
    ];
    for (const spec of specs) {
      await addExpense(g.admin, g.groupId, { amount: 9_999, payer: a, spec });
    }
    expect(await count("select count(*) from expenses where group_id = $1", g.groupId)).toBe(3);
  });
});

describe("double submit", () => {
  it("makes one expense when the same request is sent twice", async () => {
    const g = await seedGroup();
    const e: Expense = {
      id: randomUUID(),
      amount: 50_000,
      payer: g.adminMemberId,
      spec: { type: "equal", members: [g.adminMemberId, g.memberMemberId] },
    };
    expect(await addExpense(g.admin, g.groupId, e)).toBe(e.id);
    expect(await addExpense(g.admin, g.groupId, e)).toBe(e.id);
    expect(await count("select count(*) from expense_versions where expense_id = $1", e.id)).toBe(
      1,
    );
    expect(await count("select count(*) from ledger_events where expense_id = $1", e.id)).toBe(1);
  });

  it("makes one expense when five identical requests race", async () => {
    const g = await seedGroup();
    const e: Expense = {
      id: randomUUID(),
      amount: 12_345,
      payer: g.memberMemberId,
      spec: { type: "equal", members: [g.adminMemberId, g.memberMemberId, g.ghostId] },
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => addExpense(g.member, g.groupId, e)),
    );
    expect(results).toEqual(Array(5).fill(e.id));
    expect(await count("select count(*) from expenses where id = $1", e.id)).toBe(1);
    expect(await count("select count(*) from ledger_events where expense_id = $1", e.id)).toBe(1);
  });

  it("refuses a reused id with different content instead of overwriting", async () => {
    const g = await seedGroup();
    const id = randomUUID();
    const base = {
      id,
      payer: g.adminMemberId,
      spec: { type: "equal", members: [g.adminMemberId] },
    } as const;
    await addExpense(g.admin, g.groupId, { ...base, amount: 100 });
    expect(await sqlState(addExpense(g.admin, g.groupId, { ...base, amount: 200 }))).toBe("HA409");

    // Nor can the id be claimed from another group.
    const other = await seedGroup();
    expect(
      await sqlState(
        addExpense(other.admin, other.groupId, {
          id,
          amount: 100,
          payer: other.adminMemberId,
          spec: { type: "equal", members: [other.adminMemberId] },
        }),
      ),
    ).toBe("HA409");
  });
});

describe("splits that don't add up are refused", () => {
  it("refuses splits that miss the total, rigged equal shares, and bad percentages", async () => {
    const g = await seedGroup();
    const [a, b] = [g.adminMemberId, g.memberMemberId];
    // Sum ≠ amount.
    expect(
      await sqlState(addRaw(g.admin, g.groupId, a, "exact", [a, b], [500, 400], null, 1000)),
    ).toBe("HA422");
    // "Equal", but one person pays everything.
    expect(await sqlState(addRaw(g.admin, g.groupId, a, "equal", [a, b], [0, 1000], [1, 1]))).toBe(
      "HA422",
    );
    // An equal split with a weight of 2.
    expect(await sqlState(addRaw(g.admin, g.groupId, a, "equal", [a, b], [667, 333], [2, 1]))).toBe(
      "HA422",
    );
    // Shares that move 2 paisa from one person to the other.
    expect(
      await sqlState(addRaw(g.admin, g.groupId, a, "shares", [a, b], [498, 502], [1, 1])),
    ).toBe("HA422");
    // Percentages summing to 99.99%.
    expect(
      await sqlState(
        addRaw(g.admin, g.groupId, a, "percentages", [a, b], [500, 500], [5000, 4999]),
      ),
    ).toBe("HA422");
    // A negative share to balance a bigger one.
    expect(
      await sqlState(addRaw(g.admin, g.groupId, a, "exact", [a, b], [1100, -100], null)),
    ).not.toBe("no-error");
    // Nobody in the split, and someone listed twice.
    expect(await sqlState(addRaw(g.admin, g.groupId, a, "exact", [], [], null, 100))).toBe("HA422");
    expect(await sqlState(addRaw(g.admin, g.groupId, a, "exact", [a, a], [50, 50], null))).toBe(
      "HA422",
    );
    expect(await count("select count(*) from expenses where group_id = $1", g.groupId)).toBe(0);
  });

  it("refuses payers and split members from another group", async () => {
    const g = await seedGroup();
    const other = await seedGroup();
    const a = g.adminMemberId;
    expect(
      await sqlState(addRaw(g.admin, g.groupId, other.adminMemberId, "exact", [a], [100], null)),
    ).toBe("HA422");
    expect(
      await sqlState(addRaw(g.admin, g.groupId, a, "exact", [a, other.ghostId], [50, 50], null)),
    ).toBe("HA422");
  });
});

describe("who may read and write", () => {
  it("gives an outsider nothing: no writes, no rows, no balances", async () => {
    const g = await seedGroup();
    await addExpense(g.admin, g.groupId, {
      amount: 1000,
      payer: g.adminMemberId,
      spec: { type: "equal", members: [g.adminMemberId] },
    });
    const stranger = await createUser("Stranger");
    expect(
      await sqlState(
        addExpense(stranger, g.groupId, {
          amount: 1000,
          payer: g.adminMemberId,
          spec: { type: "equal", members: [g.adminMemberId] },
        }),
      ),
    ).toBe("HA404");
    for (const table of ["expenses", "expense_versions", "expense_splits", "ledger_events"]) {
      const rows = await asUser(stranger, (db) => db.query(`select * from ${table}`));
      expect(rows.rowCount, table).toBe(0);
    }
    expect(await balances(stranger, g.groupId)).toEqual({});
  });

  it("gives the app role no INSERT, UPDATE or DELETE on any ledger table", async () => {
    const g = await seedGroup();
    for (const table of ["expenses", "expense_versions", "expense_splits", "ledger_events"]) {
      for (const sql of [
        `insert into ${table} default values`,
        `update ${table} set group_id = group_id`,
        `delete from ${table}`,
      ]) {
        expect(await sqlState(asUser(g.admin, (db) => db.query(sql))), sql).toBe("42501");
      }
    }
    expect(await sqlState(app.query("select * from internal.group_counters"))).toBe("42501");
  });
});

describe("bypassing the app (as the table owner)", () => {
  async function seededExpense() {
    const g = await seedGroup();
    const id = await addExpense(g.admin, g.groupId, {
      amount: 90_000,
      payer: g.adminMemberId,
      spec: { type: "equal", members: [g.adminMemberId, g.memberMemberId, g.ghostId] },
    });
    return { ...g, id };
  }

  it("can't UPDATE, DELETE or TRUNCATE history", async () => {
    const e = await seededExpense();
    const attempts = [
      `update expense_versions set amount = 1 where expense_id = '${e.id}'`,
      `update expense_splits set amount = 0 where expense_id = '${e.id}'`,
      `delete from expense_splits where expense_id = '${e.id}'`,
      `delete from ledger_events where expense_id = '${e.id}'`,
      `update expenses set created_at = now() where id = '${e.id}'`,
      "truncate expense_splits cascade",
      "truncate ledger_events cascade",
    ];
    for (const sql of attempts) {
      expect(await sqlState(owner.query(sql)), sql).toBe("HA409");
    }
  });

  it("fails at COMMIT when a hand-written version's splits don't sum to its amount", async () => {
    const e = await seededExpense();
    const result = asOwner(async (q) => {
      await q(
        `insert into expense_versions (expense_id, version, group_id, description, amount,
           payer_member_id, split_type, spent_on, author_member_id)
         values ($1, 2, $2, 'Edited by hand', 90000, $3, 'exact', '2026-12-20', $3)`,
        [e.id, e.groupId, e.adminMemberId],
      );
      await q(
        `insert into expense_splits (expense_id, version, group_id, member_id, amount)
         values ($1, 2, $2, $3, 1)`,
        [e.id, e.groupId, e.memberMemberId],
      );
      await q(
        `insert into ledger_events (group_id, seq, kind, expense_id, version, actor_member_id)
         values ($1, 0, 'expense.revised', $2, 2, $3)`,
        [e.groupId, e.id, e.adminMemberId],
      );
    });
    expect(await sqlState(result)).toBe("HA422");
    expect(await count("select count(*) from expense_versions where expense_id = $1", e.id)).toBe(
      1,
    );
  });

  it("fails at COMMIT when a split is slipped into an already-committed version", async () => {
    const e = await seededExpense();
    const stranger = await seedGroup();
    // Someone in this group but not on the expense: the sum check catches it.
    const zara = await call<string>(e.admin, "add_ghost_member", e.groupId, "Zara");
    const extra = asOwner(async (q) => {
      await q(
        `insert into expense_splits (expense_id, version, group_id, member_id, amount, weight)
         values ($1, 1, $2, $3, 100, 1)`,
        [e.id, e.groupId, zara],
      );
    });
    expect(await sqlState(extra)).toBe("HA422");
    // A member of another group: the composite foreign key catches it.
    const foreign = owner.query(
      `insert into expense_splits (expense_id, version, group_id, member_id, amount, weight)
       values ($1, 1, $2, $3, 0, 1)`,
      [e.id, e.groupId, stranger.adminMemberId],
    );
    expect(await sqlState(foreign)).toBe("23503");
  });

  it("fails at COMMIT for a version without a ledger event, or after a gap", async () => {
    const e = await seededExpense();
    const insertVersion = (version: number) =>
      asOwner(async (q) => {
        await q(
          `insert into expense_versions (expense_id, version, group_id, description, amount,
             payer_member_id, split_type, spent_on, author_member_id)
           values ($1, $2, $3, 'Hand-made', 100, $4, 'exact', '2026-12-20', $4)`,
          [e.id, version, e.groupId, e.adminMemberId],
        );
        await q(
          `insert into expense_splits (expense_id, version, group_id, member_id, amount)
           values ($1, $2, $3, $4, 100)`,
          [e.id, version, e.groupId, e.adminMemberId],
        );
      });
    expect(await sqlState(insertVersion(2))).toBe("HA422"); // no event
    expect(await sqlState(insertVersion(5))).toBe("HA422"); // versions 2-4 missing
  });

  it("assigns seq itself: a hand-picked seq is overwritten with the next one", async () => {
    const e = await seededExpense();
    await asOwner(async (q) => {
      await q(
        `insert into expense_versions (expense_id, version, group_id, description, amount,
           payer_member_id, split_type, spent_on, author_member_id)
         values ($1, 2, $2, 'Owner fix', 100, $3, 'exact', '2026-12-20', $3)`,
        [e.id, e.groupId, e.adminMemberId],
      );
      await q(
        `insert into expense_splits (expense_id, version, group_id, member_id, amount)
         values ($1, 2, $2, $3, 100)`,
        [e.id, e.groupId, e.adminMemberId],
      );
      await q(
        `insert into ledger_events (group_id, seq, kind, expense_id, version, actor_member_id)
         values ($1, 999, 'expense.revised', $2, 2, $3)`,
        [e.groupId, e.id, e.adminMemberId],
      );
    });
    const { rows } = await owner.query<{ seq: string }>(
      "select seq from ledger_events where group_id = $1 order by seq",
      [e.groupId],
    );
    expect(rows.map((r) => Number(r.seq))).toEqual([1, 2]);
  });
});

describe("editing and deleting", () => {
  async function expenseWithVersion() {
    const g = await seedGroup();
    const everyone = [g.adminMemberId, g.memberMemberId, g.ghostId];
    const id = await addExpense(g.admin, g.groupId, {
      amount: 90_000,
      payer: g.adminMemberId,
      spec: { type: "equal", members: everyone },
    });
    return { ...g, id, everyone };
  }

  it("lets any member revise; history keeps every version; balances use the latest", async () => {
    const e = await expenseWithVersion();
    const revised: Expense = {
      description: "Dinner (with tip)",
      amount: 99_000,
      payer: e.adminMemberId,
      spec: { type: "equal", members: e.everyone },
    };
    expect(await call(e.member, "revise_expense", e.id, 1, ...contentArgs(revised))).toBe(2);

    const history = await asUser(e.admin, async (db) => {
      const { rows } = await db.query<{
        version: number;
        amount: string;
        author_member_id: string;
      }>(
        "select version, amount, author_member_id from expense_versions where expense_id = $1 order by version",
        [e.id],
      );
      return rows.map((r) => [r.version, Number(r.amount), r.author_member_id]);
    });
    expect(history).toEqual([
      [1, 90_000, e.adminMemberId],
      [2, 99_000, e.memberMemberId],
    ]);
    expect((await balances(e.admin, e.groupId))[e.adminMemberId]).toBe(66_000);
  });

  it("refuses an edit based on a stale version, and treats a retried edit as done", async () => {
    const e = await expenseWithVersion();
    const edit = (amount: number): Expense => ({
      amount,
      payer: e.adminMemberId,
      spec: { type: "equal", members: e.everyone },
    });
    expect(await call(e.member, "revise_expense", e.id, 1, ...contentArgs(edit(30_000)))).toBe(2);
    // The same request again (a retry): no new version.
    expect(await call(e.member, "revise_expense", e.id, 1, ...contentArgs(edit(30_000)))).toBe(2);
    // Someone else, still looking at version 1, edits differently: refused.
    expect(
      await sqlState(call(e.admin, "revise_expense", e.id, 1, ...contentArgs(edit(60_000)))),
    ).toBe("HA409");
    expect(await count("select count(*) from expense_versions where expense_id = $1", e.id)).toBe(
      2,
    );
  });

  it("deletes as a new version, drops it from balances, and allows no edits after", async () => {
    const e = await expenseWithVersion();
    expect(await call(e.member, "delete_expense", e.id, 1)).toBe(2);
    expect(await call(e.member, "delete_expense", e.id, 1)).toBe(2); // retry
    expect(await sqlState(call(e.admin, "delete_expense", e.id, 2))).toBe("HA409");
    expect(
      await sqlState(
        call(
          e.admin,
          "revise_expense",
          e.id,
          2,
          ...contentArgs({
            amount: 1,
            payer: e.adminMemberId,
            spec: { type: "equal", members: [e.adminMemberId] },
          }),
        ),
      ),
    ).toBe("HA409");

    expect(Object.values(await balances(e.admin, e.groupId))).toEqual([0, 0, 0]);
    const kinds = await asUser(e.admin, async (db) => {
      const { rows } = await db.query<{ kind: string }>(
        "select kind from ledger_events where expense_id = $1 order by seq",
        [e.id],
      );
      return rows.map((r) => r.kind);
    });
    expect(kinds).toEqual(["expense.created", "expense.deleted"]);
  });

  it("keeps someone who left on old expenses, but not on new ones", async () => {
    const e = await expenseWithVersion();
    await call(e.admin, "remove_member", e.memberMemberId);
    // A new expense can't include them.
    expect(
      await sqlState(
        addExpense(e.admin, e.groupId, {
          amount: 1000,
          payer: e.adminMemberId,
          spec: { type: "equal", members: e.everyone },
        }),
      ),
    ).toBe("HA422");
    // The old one can still be corrected with them on it.
    const fixed: Expense = {
      amount: 93_000,
      payer: e.adminMemberId,
      spec: { type: "equal", members: e.everyone },
    };
    expect(await call(e.admin, "revise_expense", e.id, 1, ...contentArgs(fixed))).toBe(2);
    // And their balance is still shown.
    expect((await balances(e.admin, e.groupId))[e.memberMemberId]).toBe(-31_000);
  });

  it("refuses edits from outsiders and members who left", async () => {
    const e = await expenseWithVersion();
    const stranger = await createUser("Stranger");
    expect(await sqlState(call(stranger, "delete_expense", e.id, 1))).toBe("HA404");
    await call(e.member, "leave_group", e.groupId);
    expect(await sqlState(call(e.member, "delete_expense", e.id, 1))).toBe("HA404");
  });
});

describe("the per-group sequence", () => {
  it("is gapless under concurrency and across failed writes", async () => {
    const g = await seedGroup();
    const ok = (amount: number) =>
      addExpense(g.admin, g.groupId, {
        amount,
        payer: g.adminMemberId,
        spec: { type: "equal", members: [g.adminMemberId, g.memberMemberId] },
      });
    await Promise.all([ok(100), ok(200), ok(300), ok(400), ok(500), ok(600)]);
    // A failing write takes and then gives back a number when it rolls back.
    expect(
      await sqlState(
        addRaw(g.admin, g.groupId, g.adminMemberId, "exact", [g.adminMemberId], [5], null, 6),
      ),
    ).toBe("HA422");
    await ok(700);

    const { rows } = await owner.query<{ seq: string }>(
      "select seq from ledger_events where group_id = $1 order by seq",
      [g.groupId],
    );
    expect(rows.map((r) => Number(r.seq))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("numbers each group independently", async () => {
    const [g1, g2] = await Promise.all([seedGroup(), seedGroup()]);
    for (const g of [g1, g2]) {
      await addExpense(g.admin, g.groupId, {
        amount: 100,
        payer: g.adminMemberId,
        spec: { type: "equal", members: [g.adminMemberId] },
      });
    }
    const seqs = await owner.query<{ seq: string }>(
      "select seq from ledger_events where group_id = any($1)",
      [[g1.groupId, g2.groupId]],
    );
    expect(seqs.rows.map((r) => Number(r.seq))).toEqual([1, 1]);
  });
});

describe("currency", () => {
  it("defaults to PKR, accepts a supported currency, and refuses others", async () => {
    const user = await createUser();
    const pkr = await call<string>(user, "create_group", "Home", "Me");
    const usd = await call<string>(user, "create_group", "Trip", "Me", null, "USD");
    const { rows } = await owner.query<{ id: string; currency: string }>(
      "select id, currency from groups where id = any($1)",
      [[pkr, usd]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.currency]))).toEqual({
      [pkr]: "PKR",
      [usd]: "USD",
    });
    expect(await sqlState(call(user, "create_group", "Moon", "Me", null, "XYZ"))).toBe("HA422");
  });

  it("can change until the first expense, then never, not even by the owner", async () => {
    const g = await seedGroup();
    await call(g.admin, "set_group_currency", g.groupId, "AED");
    expect(await sqlState(call(g.member, "set_group_currency", g.groupId, "USD"))).toBe("HA403");
    await addExpense(g.admin, g.groupId, {
      amount: 100,
      payer: g.adminMemberId,
      spec: { type: "equal", members: [g.adminMemberId] },
    });
    expect(await sqlState(call(g.admin, "set_group_currency", g.groupId, "PKR"))).toBe("HA409");
    expect(
      await sqlState(owner.query("update groups set currency = 'PKR' where id = $1", [g.groupId])),
    ).toBe("HA409");
  });
});
