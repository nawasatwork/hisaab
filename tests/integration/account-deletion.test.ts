import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  app,
  asUser,
  auth,
  call,
  closePools,
  createUser,
  newToken,
  owner,
  seedGroup,
  sqlState,
} from "./db-helpers";

/**
 * M8: deleting an account (ADR 0014, decision 1: anonymize). The person's
 * account, sessions and email go; their memberships become "Former member";
 * everyone else's history and balances are untouched.
 */

afterAll(closePools);

type Group = Awaited<ReturnType<typeof seedGroup>>;

function addExpense(g: Group, userId: string, payer: string, amount: number) {
  const members = [g.adminMemberId, g.memberMemberId].sort();
  return call(
    userId,
    "add_expense",
    randomUUID(),
    g.groupId,
    "Groceries",
    amount,
    payer,
    "equal",
    "2026-12-20",
    members,
    members.map(() => amount / 2),
    members.map(() => 1),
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

async function member(id: string) {
  const { rows } = await owner.query<{
    user_id: string | null;
    display_name: string;
    role: string;
    left_at: Date | null;
  }>("select user_id, display_name, role, left_at from group_members where id = $1", [id]);
  return rows[0]!;
}

async function count(sql: string, ...params: unknown[]) {
  const { rows } = await owner.query<{ n: number }>(`select (${sql})::int as n`, params);
  return rows[0]!.n;
}

describe("deleting your account", () => {
  it("removes the account, its sessions and email; memberships become 'Former member'", async () => {
    const g = await seedGroup();
    const { rows } = await owner.query<{ email: string }>(
      `select email from auth."user" where id = $1`,
      [g.member],
    );
    const email = rows[0]!.email;
    await auth.query(
      `insert into auth.session (expires_at, token, user_id) values (now() + interval '1 day', $1, $2)`,
      [randomUUID(), g.member],
    );
    await auth.query(
      `insert into auth.verification (identifier, value, expires_at) values ($1, 'x', now() + interval '5 minutes')`,
      [`sign-in-otp-${email}`],
    );
    await call(g.member, "hit_rate_limit", `otp:email:${email}`, 600, 5);

    await call(g.member, "delete_my_account");

    expect(await count(`select count(*) from auth."user" where id = $1`, g.member)).toBe(0);
    expect(await count(`select count(*) from auth.session where user_id = $1`, g.member)).toBe(0);
    expect(
      await count(`select count(*) from auth.verification where identifier like '%' || $1`, email),
    ).toBe(0);
    expect(
      await count(`select count(*) from internal.rate_limits where key like '%' || $1`, email),
    ).toBe(0);
    expect(
      await count(
        `select count(*) from internal.rate_limit_hits where key_hash = sha256(convert_to('otp:email:' || $1, 'UTF8'))`,
        email,
      ),
    ).toBe(0);
    expect(await member(g.memberMemberId)).toMatchObject({
      user_id: null,
      display_name: "Former member",
      role: "member",
    });
    expect((await member(g.memberMemberId)).left_at).not.toBeNull();
  });

  it("leaves everyone's balances and history exactly as they were", async () => {
    const g = await seedGroup();
    await addExpense(g, g.admin, g.adminMemberId, 3000);
    await addExpense(g, g.member, g.memberMemberId, 1000);
    const before = await balances(g.admin, g.groupId);
    const events = await count(`select count(*) from ledger_events where group_id = $1`, g.groupId);

    await call(g.member, "delete_my_account");

    expect(await balances(g.admin, g.groupId)).toEqual(before);
    expect(before[g.adminMemberId]).toBe(1000);
    expect(before[g.memberMemberId]).toBe(-1000);
    expect(await count(`select count(*) from ledger_events where group_id = $1`, g.groupId)).toBe(
      events,
    );
  });

  it("hands admin to the longest-standing member where you were the only admin", async () => {
    const g = await seedGroup();
    await call(g.admin, "delete_my_account");
    expect((await member(g.memberMemberId)).role).toBe("admin");
    expect((await member(g.adminMemberId)).display_name).toBe("Former member");
  });

  it("works when you're the only person with an account in the group", async () => {
    const solo = await createUser("Solo");
    const groupId = await call<string>(solo, "create_group", "Just me", "Solo");
    await call(solo, "add_ghost_member", groupId, "Imaginary friend");
    await expect(call(solo, "delete_my_account")).resolves.not.toThrow();
  });

  it("revokes invites you made that are still open", async () => {
    const g = await seedGroup();
    const { hash } = newToken();
    const inviteId = await call<string>(g.member, "create_invite", g.groupId, hash, 86400, 5);
    await call(g.member, "delete_my_account");
    const { rows } = await owner.query<{ revoked_at: Date | null }>(
      "select revoked_at from invites where id = $1",
      [inviteId],
    );
    expect(rows[0]!.revoked_at).not.toBeNull();
    const stranger = await createUser("Stranger");
    expect(await sqlState(call(stranger, "redeem_invite", hash, "Stranger"))).not.toBe("no-error");
  });

  it("only ever deletes the signed-in person's own account", async () => {
    expect(await sqlState(call(null, "delete_my_account"))).not.toBe("no-error");
    const g = await seedGroup();
    await call(g.member, "delete_my_account");
    // Signed in as an account that no longer exists: nothing to delete.
    expect(await sqlState(call(g.member, "delete_my_account"))).toBe("HA404");
    expect(await count(`select count(*) from auth."user" where id = $1`, g.admin)).toBe(1);
  });

  it("the app role still can't touch accounts directly", async () => {
    const id = await createUser("Untouchable");
    expect(await sqlState(app.query(`delete from auth."user" where id = $1`, [id]))).toBe("42501");
  });
});
