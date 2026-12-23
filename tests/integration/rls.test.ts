import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
 * M2 "done when": proven as the real database roles, a non-member gets zero
 * rows from every table, and every write path checks who is asking.
 */

let tables: string[] = [];

beforeAll(async () => {
  const { rows } = await owner.query<{ name: string }>(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname not like '__drizzle%'
     order by 1`,
  );
  tables = rows.map((r) => r.name);
});

afterAll(closePools);

describe("schema guards", () => {
  it("finds the M2 tables (so the loops below aren't vacuous)", () => {
    expect(tables).toEqual(expect.arrayContaining(["groups", "group_members", "invites"]));
  });

  it("has row-level security enabled on every table in public", async () => {
    const { rows } = await owner.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("gives hisaab_app no INSERT, UPDATE or DELETE on M2 tables", async () => {
    for (const table of ["groups", "group_members", "invites"]) {
      for (const privilege of ["INSERT", "UPDATE", "DELETE"]) {
        const { rows } = await owner.query<{ ok: boolean }>(
          "select has_table_privilege('hisaab_app', $1, $2) as ok",
          [`public.${table}`, privilege],
        );
        expect(rows[0]!.ok, `${privilege} on ${table}`).toBe(false);
      }
    }
  });

  it("keeps hisaab_app out of the auth and internal schemas", async () => {
    expect(await sqlState(app.query('select * from auth."session"'))).toBe("42501");
    expect(await sqlState(app.query("select * from internal.rate_limits"))).toBe("42501");
    expect(await sqlState(app.query("select internal.clean_name('x', 5)"))).toBe("42501");
  });

  it("keeps hisaab_auth out of domain data and app functions", async () => {
    expect(await sqlState(auth.query("select * from public.groups"))).toBe("42501");
    expect(await sqlState(auth.query("select * from public.group_members"))).toBe("42501");
    expect(await sqlState(auth.query("select app.current_user_id()"))).toBe("42501");
    expect(await sqlState(auth.query("select app.create_group('x', 'y')"))).toBe("42501");
  });

  it("lets hisaab_auth call exactly one app function: the rate-limit counter", async () => {
    const { rows } = await owner.query<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('app', 'internal', 'public')
         and has_function_privilege('hisaab_auth', p.oid, 'EXECUTE')`,
    );
    expect(rows.map((r) => r.proname)).toEqual(["hit_rate_limit"]);
  });

  it("does not let hisaab_app write directly, even into its own group", async () => {
    const { groupId, admin } = await seedGroup();
    const attempt = (sql: string) => sqlState(asUser(admin, (db) => db.query(sql, [groupId])));
    expect(await attempt("update groups set name = 'x' where id = $1")).toBe("42501");
    expect(await attempt("delete from group_members where group_id = $1")).toBe("42501");
    expect(
      await attempt("insert into group_members (group_id, display_name) values ($1, 'Mallory')"),
    ).toBe("42501");
  });
});

describe("reads are limited to your own groups", () => {
  it("gives a non-member zero rows from every table", async () => {
    await seedGroup();
    const outsider = await createUser("Mallory");
    for (const table of tables) {
      const count = await asUser(outsider, async (db) => {
        const { rows } = await db.query<{ n: string }>(`select count(*) as n from "${table}"`);
        return Number(rows[0]!.n);
      });
      expect(count, table).toBe(0);
    }
  });

  it("gives a signed-out connection zero rows from every table", async () => {
    await seedGroup();
    for (const table of tables) {
      const count = await asUser(null, async (db) => {
        const { rows } = await db.query<{ n: string }>(`select count(*) as n from "${table}"`);
        return Number(rows[0]!.n);
      });
      expect(count, table).toBe(0);
    }
  });

  it("shows a member their group, its members and its invites, and no one else's", async () => {
    const mine = await seedGroup("Mine");
    await seedGroup("Theirs");
    await asUser(mine.member, async (db) => {
      const groups = await db.query<{ name: string }>("select name from groups");
      expect(groups.rows.map((g) => g.name)).toEqual(["Mine"]);
      const members = await db.query("select group_id from group_members");
      expect(members.rows.every((m) => m.group_id === mine.groupId)).toBe(true);
      expect(members.rowCount).toBe(3); // Ayesha, Bilal, ghost Hamza
      const invites = await db.query("select group_id from invites");
      expect(invites.rowCount).toBe(1);
    });
  });

  it("hides the group again once you leave", async () => {
    const { groupId, member } = await seedGroup();
    await call(member, "leave_group", groupId);
    const count = await asUser(
      member,
      async (db) => (await db.query("select * from groups")).rowCount,
    );
    expect(count).toBe(0);
  });

  it("does not carry app.user_id over to the next transaction on the connection", async () => {
    const { admin } = await seedGroup();
    const client = await app.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.user_id', $1, true)", [admin]);
      expect((await client.query("select * from groups")).rowCount).toBe(1);
      await client.query("commit");
      // Same physical connection, as a pooler might hand to the next request.
      expect((await client.query("select * from groups")).rowCount).toBe(0);
      expect((await client.query("select app.current_user_id() as id")).rows[0].id).toBeNull();
    } finally {
      client.release();
    }
  });
});

describe("write functions check who is asking", () => {
  it("requires sign-in", async () => {
    expect(await sqlState(call(null, "create_group", "Trip", "Me"))).toBe("HA401");
  });

  it("validates names", async () => {
    const user = await createUser();
    expect(await sqlState(call(user, "create_group", "   ", "Me"))).toBe("HA422");
    expect(await sqlState(call(user, "create_group", "x".repeat(61), "Me"))).toBe("HA422");
  });

  it("treats outsiders as if the group doesn't exist", async () => {
    const { groupId, memberMemberId } = await seedGroup();
    const outsider = await createUser("Mallory");
    expect(await sqlState(call(outsider, "rename_group", groupId, "Pwned"))).toBe("HA404");
    expect(await sqlState(call(outsider, "add_ghost_member", groupId, "Ghost"))).toBe("HA404");
    expect(await sqlState(call(outsider, "leave_group", groupId))).toBe("HA404");
    expect(await sqlState(call(outsider, "remove_member", memberMemberId))).toBe("HA404");
    expect(await sqlState(call(outsider, "set_member_role", memberMemberId, "admin"))).toBe(
      "HA404",
    );
    expect(
      await sqlState(call(outsider, "create_invite", groupId, newToken().hash, 86400, 1)),
    ).toBe("HA404");
  });

  it("reserves admin actions for admins", async () => {
    const { groupId, member, adminMemberId, memberMemberId } = await seedGroup();
    expect(await sqlState(call(member, "rename_group", groupId, "Mine now"))).toBe("HA403");
    expect(await sqlState(call(member, "set_member_role", memberMemberId, "admin"))).toBe("HA403");
    expect(await sqlState(call(member, "remove_member", adminMemberId))).toBe("HA403");
    expect(await sqlState(call(member, "rename_member", adminMemberId, "Boss"))).toBe("HA403");
  });

  it("lets members add and rename ghosts, and rename themselves", async () => {
    const { groupId, member, memberMemberId, ghostId } = await seedGroup();
    await call(member, "add_ghost_member", groupId, "Zainab");
    await call(member, "rename_member", ghostId, "Hamza R.");
    await call(member, "rename_member", memberMemberId, "Bilal A.");
    const names = await asUser(member, async (db) =>
      (await db.query<{ display_name: string }>("select display_name from group_members")).rows.map(
        (r) => r.display_name,
      ),
    );
    expect(names).toEqual(expect.arrayContaining(["Zainab", "Hamza R.", "Bilal A."]));
  });

  it("lets admins rename the group, change roles and remove members", async () => {
    const { groupId, admin, member, memberMemberId } = await seedGroup();
    await call(admin, "rename_group", groupId, "Flat 5C");
    await call(admin, "set_member_role", memberMemberId, "admin");
    await call(member, "rename_group", groupId, "Flat 5C (new admin)");
    await call(member, "set_member_role", memberMemberId, "member"); // demote self: Ayesha remains
    await call(admin, "remove_member", memberMemberId);
    expect(await sqlState(call(member, "rename_group", groupId, "x"))).toBe("HA404");
  });

  it("never makes a ghost an admin", async () => {
    const { admin, ghostId } = await seedGroup();
    expect(await sqlState(call(admin, "set_member_role", ghostId, "admin"))).toBe("HA409");
  });

  it("sends you to leave instead of removing yourself", async () => {
    const { admin, adminMemberId } = await seedGroup();
    expect(await sqlState(call(admin, "remove_member", adminMemberId))).toBe("HA409");
  });
});

describe("a group always keeps an admin", () => {
  it("stops the last admin leaving while others remain, until someone is promoted", async () => {
    const { groupId, admin, memberMemberId } = await seedGroup();
    expect(await sqlState(call(admin, "leave_group", groupId))).toBe("HA409");
    await call(admin, "set_member_role", memberMemberId, "admin");
    await call(admin, "leave_group", groupId);
  });

  it("stops the last admin demoting themselves", async () => {
    const { admin, adminMemberId } = await seedGroup();
    expect(await sqlState(call(admin, "set_member_role", adminMemberId, "member"))).toBe("HA409");
  });

  it("lets the last signed-up person leave (only ghosts remain)", async () => {
    const admin = await createUser();
    const groupId = await call<string>(admin, "create_group", "Solo", "Me");
    await call(admin, "add_ghost_member", groupId, "Ghost");
    await call(admin, "leave_group", groupId);
  });

  it("serialises two admins leaving at the same moment: exactly one succeeds", async () => {
    const { groupId, admin, member, memberMemberId } = await seedGroup();
    await call(admin, "set_member_role", memberMemberId, "admin");
    // A third, plain member stays, so the group must keep an admin.
    const third = await createUser("Zainab");
    const { hash } = newToken();
    await call(admin, "create_invite", groupId, hash, 86400, 1);
    await call(third, "redeem_invite", hash, "Zainab");

    // A leaves inside an open transaction; B tries to leave meanwhile.
    const a = await app.connect();
    const b = await app.connect();
    try {
      await a.query("begin");
      await a.query("select set_config('app.user_id', $1, true)", [admin]);
      await a.query("select app.leave_group($1)", [groupId]);

      await b.query("begin");
      await b.query("select set_config('app.user_id', $1, true)", [member]);
      const bLeaves = b.query("select app.leave_group($1)", [groupId]).then(
        () => "ok",
        (e: { code?: string }) => e.code,
      );
      // B is blocked on the group row lock until A commits.
      await new Promise((r) => setTimeout(r, 300));
      await a.query("commit");
      expect(await bLeaves).toBe("HA409");
      await b.query("rollback");
    } finally {
      a.release();
      b.release();
    }
  });
});
