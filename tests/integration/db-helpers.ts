import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { inject } from "vitest";

/**
 * Connections as the three real roles. Tests never use the owner to check a
 * rule; only to arrange data the app couldn't (e.g. back-dating an invite).
 */
export const owner = new Pool({ connectionString: inject("ownerUrl"), max: 4 });
export const app = new Pool({ connectionString: inject("appUrl"), max: 6 });
export const auth = new Pool({ connectionString: inject("authUrl"), max: 2 });

export async function closePools() {
  await Promise.all([owner.end(), app.end(), auth.end()]);
}

/** A signed-up user, created the way Better Auth does: as hisaab_auth. */
export async function createUser(name = "Test User"): Promise<string> {
  const email = `${randomUUID()}@example.test`;
  const { rows } = await auth.query<{ id: string }>(
    `insert into auth."user" (name, email, email_verified) values ($1, $2, true) returning id`,
    [name, email],
  );
  return rows[0]!.id;
}

/**
 * Run fn as hisaab_app with app.user_id set for one transaction, exactly as
 * src/db/with-user.ts does in production. Pass null for "signed out".
 */
export async function asUser<T>(
  userId: string | null,
  fn: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await app.connect();
  try {
    await client.query("begin");
    if (userId) await client.query("select set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Call one app.* function as a user and return its single scalar result. */
export async function call<T = unknown>(
  userId: string | null,
  fn: string,
  ...args: unknown[]
): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(", ");
  return asUser(userId, async (db) => {
    const { rows } = await db.query(`select app.${fn}(${params}) as result`, args);
    return rows[0]?.result as T;
  });
}

/** The SQLSTATE a promise rejects with (e.g. "HA404", "42501"). */
export async function sqlState(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code ?? "no-code";
  }
  return "no-error";
}

export function newToken() {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest();
  return { token, hash };
}

/** A group with an admin, a signed-up member and a ghost. */
export async function seedGroup(name = "Flat 4B") {
  const admin = await createUser("Ayesha");
  const member = await createUser("Bilal");
  const groupId = await call<string>(admin, "create_group", name, "Ayesha");
  const { hash } = newToken();
  await call(admin, "create_invite", groupId, hash, 86400, 5);
  await call(member, "redeem_invite", hash, "Bilal");
  const ghostId = await call<string>(admin, "add_ghost_member", groupId, "Hamza");
  const memberRow = await asUser(admin, async (db) => {
    const { rows } = await db.query<{ id: string; user_id: string | null }>(
      "select id, user_id from group_members where group_id = $1",
      [groupId],
    );
    return rows;
  });
  const idOf = (userId: string) => memberRow.find((r) => r.user_id === userId)!.id;
  return {
    groupId,
    admin,
    member,
    ghostId,
    adminMemberId: idOf(admin),
    memberMemberId: idOf(member),
  };
}
