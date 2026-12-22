import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";

/**
 * The foundation every RLS proof in M2 stands on: the app's database role
 * cannot step around row-level security.
 *
 * Postgres skips RLS for superusers, for roles with BYPASSRLS, and for a
 * table's owner. So we prove the app role is none of these, including through
 * any role it inherits from (a classic trap: on some managed providers,
 * console-created roles join a group role that has BYPASSRLS).
 */

let app: Client;
let owner: Client;

beforeAll(async () => {
  app = new Client({ connectionString: inject("appUrl") });
  owner = new Client({ connectionString: inject("ownerUrl") });
  await Promise.all([app.connect(), owner.connect()]);
});

afterAll(async () => {
  await Promise.all([app.end(), owner.end()]);
});

describe("migrations", () => {
  it("are recorded, and re-running them is a no-op", async () => {
    const before = await owner.query("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    expect(before.rows[0].n).toBeGreaterThanOrEqual(1);

    await runMigrations(inject("ownerUrl"));

    const after = await owner.query("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});

describe("the hisaab_app role", () => {
  it("is the role the app connects as", async () => {
    const { rows } = await app.query("SELECT current_user AS who");
    expect(rows[0].who).toBe("hisaab_app");
  });

  it("is not a superuser and cannot bypass RLS, directly or through any inherited role", async () => {
    const { rows } = await app.query(`
      SELECT r.rolname, r.rolsuper, r.rolbypassrls
      FROM pg_roles r
      WHERE pg_has_role(current_user, r.oid, 'MEMBER')
    `);
    // At least the role itself is listed.
    expect(rows.map((r) => r.rolname)).toContain("hisaab_app");
    const privileged = rows.filter((r) => r.rolsuper || r.rolbypassrls);
    expect(privileged).toEqual([]);
  });

  it("owns no tables", async () => {
    const { rows } = await app.query(
      "SELECT count(*)::int AS n FROM pg_tables WHERE tableowner = current_user",
    );
    expect(rows[0].n).toBe(0);
  });

  it("cannot create tables", async () => {
    await expect(app.query("CREATE TABLE sneaky (id int)")).rejects.toThrow(/permission denied/);
  });

  it("by default may SELECT and INSERT new tables, but not UPDATE or DELETE", async () => {
    // A table created by the owner, as every migration will.
    await owner.query("CREATE TABLE privilege_probe (id int PRIMARY KEY, note text)");
    try {
      await app.query("INSERT INTO privilege_probe VALUES (1, 'hello')");
      const { rows } = await app.query("SELECT note FROM privilege_probe WHERE id = 1");
      expect(rows[0].note).toBe("hello");

      await expect(app.query("UPDATE privilege_probe SET note = 'changed'")).rejects.toThrow(
        /permission denied/,
      );
      await expect(app.query("DELETE FROM privilege_probe")).rejects.toThrow(/permission denied/);
    } finally {
      await owner.query("DROP TABLE privilege_probe");
    }
  });
});
