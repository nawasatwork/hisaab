import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  app,
  asUser,
  call,
  closePools,
  createUser,
  newToken,
  owner,
  seedGroup,
  sqlState,
} from "./db-helpers";

/**
 * M2 "done when": the invite-token abuse tests. Expired, revoked, used up,
 * forged and raced invites never let anyone in.
 */

afterAll(closePools);

type Preview = {
  status: string;
  group_id: string | null;
  group_name: string | null;
  inviter_name: string | null;
  target_name: string | null;
  member_count: number | null;
};

async function preview(userId: string | null, hash: Buffer): Promise<Preview> {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<Preview>("select * from app.invite_preview($1)", [hash]);
    return rows[0]!;
  });
}

const INVALID: Preview = {
  status: "invalid",
  group_id: null,
  group_name: null,
  inviter_name: null,
  target_name: null,
  member_count: null,
};

async function invite(userId: string, groupId: string, maxUses = 1, target?: string) {
  const { hash } = newToken();
  const inviteId = await call<string>(
    userId,
    "create_invite",
    groupId,
    hash,
    86400,
    maxUses,
    target ?? null,
  );
  return { hash, inviteId };
}

async function useCount(inviteId: string) {
  const { rows } = await owner.query<{ use_count: number }>(
    "select use_count from invites where id = $1",
    [inviteId],
  );
  return rows[0]!.use_count;
}

describe("a valid invite", () => {
  it("previews the group to someone signed out, then lets them join", async () => {
    const { groupId, admin } = await seedGroup("Flat 4B");
    const { hash, inviteId } = await invite(admin, groupId);
    expect(await preview(null, hash)).toMatchObject({
      status: "valid",
      group_name: "Flat 4B",
      inviter_name: "Ayesha",
      member_count: 3,
    });

    const zainab = await createUser("Zainab");
    expect(await call(zainab, "redeem_invite", hash, "Zainab")).toBe(groupId);
    expect(await useCount(inviteId)).toBe(1);
    expect(await preview(zainab, hash)).toMatchObject({ status: "member" });
  });

  it("does not spend a use when an existing member opens it again", async () => {
    const { groupId, admin, member } = await seedGroup();
    const { hash, inviteId } = await invite(admin, groupId, 2);
    await call(member, "redeem_invite", hash, "Bilal");
    expect(await useCount(inviteId)).toBe(0);
  });

  it("lets someone who left come back as a plain member", async () => {
    const { groupId, admin, member, memberMemberId } = await seedGroup();
    await call(admin, "set_member_role", memberMemberId, "admin");
    await call(admin, "set_member_role", memberMemberId, "member");
    await call(member, "leave_group", groupId);
    const { hash } = await invite(admin, groupId);
    await call(member, "redeem_invite", hash, "Bilal");
    const rows = await asUser(
      member,
      async (db) =>
        (await db.query("select role, left_at from group_members where user_id = $1", [member]))
          .rows,
    );
    expect(rows).toEqual([{ role: "member", left_at: null }]);
  });
});

describe("abuse: expired, revoked, used up, forged", () => {
  it("rejects an expired invite, and previews it as generic invalid", async () => {
    const { groupId, admin } = await seedGroup();
    const { hash, inviteId } = await invite(admin, groupId);
    await owner.query("update invites set expires_at = now() - interval '1 second' where id = $1", [
      inviteId,
    ]);
    const user = await createUser();
    expect(await sqlState(call(user, "redeem_invite", hash, "Late"))).toBe("HA404");
    expect(await preview(user, hash)).toEqual(INVALID);
  });

  it("rejects a revoked invite", async () => {
    const { groupId, admin } = await seedGroup();
    const { hash, inviteId } = await invite(admin, groupId, 10);
    await call(admin, "revoke_invite", inviteId);
    const user = await createUser();
    expect(await sqlState(call(user, "redeem_invite", hash, "Too late"))).toBe("HA404");
    expect(await preview(null, hash)).toEqual(INVALID);
  });

  it("stops at its use limit", async () => {
    const { groupId, admin } = await seedGroup();
    const { hash, inviteId } = await invite(admin, groupId, 2);
    await call(await createUser(), "redeem_invite", hash, "One");
    await call(await createUser(), "redeem_invite", hash, "Two");
    expect(await sqlState(call(await createUser(), "redeem_invite", hash, "Three"))).toBe("HA404");
    expect(await useCount(inviteId)).toBe(2);
    expect(await preview(null, hash)).toEqual(INVALID);
  });

  it("rejects forged and truncated tokens identically", async () => {
    await seedGroup();
    const user = await createUser();
    for (const hash of [randomBytes(32), randomBytes(16), Buffer.alloc(0)]) {
      expect(await sqlState(call(user, "redeem_invite", hash, "Mallory"))).toBe("HA404");
      expect(await preview(null, hash)).toEqual(INVALID);
    }
  });

  it("requires sign-in to redeem", async () => {
    const { groupId, admin } = await seedGroup();
    const { hash } = await invite(admin, groupId);
    expect(await sqlState(call(null, "redeem_invite", hash, "Anon"))).toBe("HA401");
  });

  it("lets exactly one of two simultaneous redemptions take the last use", async () => {
    const { groupId, admin } = await seedGroup();
    const { hash, inviteId } = await invite(admin, groupId, 1);
    const [first, second] = [await createUser("Racer 1"), await createUser("Racer 2")];

    // First redeemer holds the invite row lock in an open transaction.
    const a = await app.connect();
    const b = await app.connect();
    try {
      await a.query("begin");
      await a.query("select set_config('app.user_id', $1, true)", [first]);
      await a.query("select app.redeem_invite($1, 'Racer 1')", [hash]);

      await b.query("begin");
      await b.query("select set_config('app.user_id', $1, true)", [second]);
      const secondResult = b.query("select app.redeem_invite($1, 'Racer 2')", [hash]).then(
        () => "joined",
        (e: { code?: string }) => e.code,
      );
      await new Promise((r) => setTimeout(r, 300)); // B is now waiting on the lock
      await a.query("commit");
      expect(await secondResult).toBe("HA404");
      await b.query("rollback");
    } finally {
      a.release();
      b.release();
    }
    expect(await useCount(inviteId)).toBe(1);
  });

  it("validates invite settings", async () => {
    const { groupId, admin, ghostId } = await seedGroup();
    const create = (expires: number, uses: number, target: string | null = null) =>
      sqlState(call(admin, "create_invite", groupId, newToken().hash, expires, uses, target));
    expect(await create(60, 1)).toBe("HA422"); // under an hour
    expect(await create(31 * 86400, 1)).toBe("HA422"); // over 30 days
    expect(await create(86400, 0)).toBe("HA422");
    expect(await create(86400, 51)).toBe("HA422");
    expect(await create(86400, 2, ghostId)).toBe("HA422"); // targeted must be single-use
  });
});

describe("revoking", () => {
  it("lets the creator or an admin revoke, but not another member", async () => {
    const { groupId, admin, member } = await seedGroup();
    const third = await createUser("Zainab");
    const joined = await invite(admin, groupId);
    await call(third, "redeem_invite", joined.hash, "Zainab");

    const byAdmin = await invite(admin, groupId);
    const byMember = await invite(member, groupId);
    expect(await sqlState(call(third, "revoke_invite", byAdmin.inviteId))).toBe("HA403");
    expect(await sqlState(call(third, "revoke_invite", byMember.inviteId))).toBe("HA403");
    await call(member, "revoke_invite", byMember.inviteId); // own invite
    await call(admin, "revoke_invite", byAdmin.inviteId);
  });

  it("hides an invite's existence from outsiders", async () => {
    const { groupId, admin } = await seedGroup();
    const { inviteId } = await invite(admin, groupId);
    expect(await sqlState(call(await createUser(), "revoke_invite", inviteId))).toBe("HA404");
  });
});

describe("claiming a ghost member", () => {
  it("attaches the signed-up user to the ghost's row, once", async () => {
    const { groupId, admin, ghostId } = await seedGroup();
    const { hash } = await invite(admin, groupId, 1, ghostId);
    expect(await preview(null, hash)).toMatchObject({ status: "valid", target_name: "Hamza" });

    const hamza = await createUser("Hamza Raza");
    await call(hamza, "redeem_invite", hash, "Hamza Raza");
    const row = await asUser(
      hamza,
      async (db) =>
        (await db.query("select user_id, display_name from group_members where id = $1", [ghostId]))
          .rows[0],
    );
    // Same row (so M3 history follows), now signed up; the group's name for them is kept.
    expect(row).toEqual({ user_id: hamza, display_name: "Hamza" });

    expect(
      await sqlState(call(admin, "create_invite", groupId, newToken().hash, 86400, 1, ghostId)),
    ).toBe("HA409");
  });

  it("is invalid once the ghost has been removed", async () => {
    const { groupId, admin, ghostId } = await seedGroup();
    const { hash } = await invite(admin, groupId, 1, ghostId);
    await call(admin, "remove_member", ghostId);
    expect(await preview(null, hash)).toEqual(INVALID);
    expect(await sqlState(call(await createUser(), "redeem_invite", hash, "Hamza"))).toBe("HA404");
  });
});

describe("orphaned groups", () => {
  it("makes the first person to join a ghost-only group its admin", async () => {
    const founder = await createUser();
    const groupId = await call<string>(founder, "create_group", "Old trip", "Founder");
    await call(founder, "add_ghost_member", groupId, "Ghost");
    const { hash } = await invite(founder, groupId, 1);
    await call(founder, "leave_group", groupId);

    const newcomer = await createUser("Newcomer");
    await call(newcomer, "redeem_invite", hash, "Newcomer");
    const role = await asUser(
      newcomer,
      async (db) =>
        (await db.query("select role from group_members where user_id = $1", [newcomer])).rows[0]
          .role,
    );
    expect(role).toBe("admin");
  });
});

describe("rate limit counter", () => {
  it("allows up to the limit in a window, then resets", async () => {
    const key = `test:${randomBytes(6).toString("hex")}`;
    const hit = () => call<boolean>(null, "hit_rate_limit", key, 1, 2);
    expect([await hit(), await hit(), await hit()]).toEqual([true, true, false]);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await hit()).toBe(true);
  });
});
