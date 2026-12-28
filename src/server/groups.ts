import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { getDb } from "@/db/client";
import type { MemberRole } from "@/db/schema";
import { withUser } from "@/db/with-user";
import { AppError } from "@/db/errors";

/**
 * Reads for the groups screens. Every query runs through withUser, so RLS
 * decides which rows exist; nothing here filters by user on its own.
 */

export type GroupSummary = {
  id: string;
  name: string;
  memberCount: number;
  memberNames: string[];
  myRole: MemberRole;
};

export type Member = {
  id: string;
  displayName: string;
  role: MemberRole;
  isGhost: boolean;
  isMe: boolean;
};

export type ActiveInvite = {
  id: string;
  createdBy: string;
  createdByMe: boolean;
  targetName: string | null;
  useCount: number;
  maxUses: number;
  expiresAt: Date;
};

export type GroupDetail = {
  id: string;
  name: string;
  me: Member;
  members: Member[];
  invites: ActiveInvite[];
};

export async function listMyGroups(userId: string): Promise<GroupSummary[]> {
  return withUser(userId, async (tx) => {
    const { rows } = await tx.execute<{
      id: string;
      name: string;
      member_count: number;
      member_names: string[];
      my_role: MemberRole;
    }>(sql`
      select g.id, g.name,
             count(m.id) filter (where m.left_at is null)::int as member_count,
             (array_agg(m.display_name order by m.joined_at) filter (where m.left_at is null))[1:5]
               as member_names,
             max(m.role) filter (where m.user_id = app.current_user_id()) as my_role
      from groups g
      join group_members m on m.group_id = g.id
      group by g.id
      order by g.created_at desc`);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      memberCount: r.member_count,
      memberNames: r.member_names ?? [],
      myRole: r.my_role,
    }));
  });
}

export async function getGroup(userId: string, groupId: string): Promise<GroupDetail | null> {
  if (!isUuid(groupId)) return null;
  return withUser(userId, async (tx) => {
    const group = await tx.execute<{ id: string; name: string }>(
      sql`select id, name from groups where id = ${groupId}`,
    );
    const row = group.rows[0];
    if (!row) return null; // not a member, or no such group: RLS makes these the same

    const members = await tx.execute<{
      id: string;
      display_name: string;
      role: MemberRole;
      user_id: string | null;
    }>(sql`
      select id, display_name, role, user_id from group_members
      where group_id = ${groupId} and left_at is null
      order by (role = 'admin') desc, (user_id is null), lower(display_name)`);

    const list: Member[] = members.rows.map((m) => ({
      id: m.id,
      displayName: m.display_name,
      role: m.role,
      isGhost: m.user_id === null,
      isMe: m.user_id === userId,
    }));
    const me = list.find((m) => m.isMe);
    if (!me) return null;

    const invites = await tx.execute<{
      id: string;
      created_by: string;
      created_by_member_id: string;
      target_name: string | null;
      use_count: number;
      max_uses: number;
      expires_at: Date;
    }>(sql`
      select i.id, c.display_name as created_by, i.created_by_member_id, t.display_name as target_name,
             i.use_count, i.max_uses, i.expires_at
      from invites i
      join group_members c on c.id = i.created_by_member_id
      left join group_members t on t.id = i.target_member_id
      where i.group_id = ${groupId} and i.revoked_at is null and i.expires_at > now()
        and i.use_count < i.max_uses
        and (i.target_member_id is null or (t.user_id is null and t.left_at is null))
      order by i.created_at desc`);

    return {
      id: row.id,
      name: row.name,
      me,
      members: list,
      invites: invites.rows.map((i) => ({
        id: i.id,
        createdBy: i.created_by,
        createdByMe: i.created_by_member_id === me.id,
        targetName: i.target_name,
        useCount: i.use_count,
        maxUses: i.max_uses,
        expiresAt: new Date(i.expires_at),
      })),
    };
  });
}

export type InvitePreview =
  | { status: "invalid" }
  | {
      status: "valid" | "member";
      groupId: string;
      groupName: string;
      inviterName: string;
      targetName: string | null;
      memberCount: number;
    };

export async function previewInvite(userId: string | null, token: string): Promise<InvitePreview> {
  const hash = hashToken(token);
  if (!hash) return { status: "invalid" };
  return withUser(userId, async (tx) => {
    const { rows } = await tx.execute<{
      status: "valid" | "member" | "invalid";
      group_id: string | null;
      group_name: string | null;
      inviter_name: string | null;
      target_name: string | null;
      member_count: number | null;
    }>(sql`select * from app.invite_preview(${hash})`);
    const r = rows[0];
    if (!r || r.status === "invalid") return { status: "invalid" };
    return {
      status: r.status,
      groupId: r.group_id!,
      groupName: r.group_name!,
      inviterName: r.inviter_name!,
      targetName: r.target_name,
      memberCount: r.member_count ?? 0,
    };
  });
}

/* ------------------------------------------------------------- helpers */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: string) => UUID.test(value);

/** A new invite token for the link, and the hash the database keeps. */
export function newInviteToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: createHash("sha256").update(token).digest() };
}

/** Hash a token from a link. Malformed tokens never reach the database. */
export function hashToken(token: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return createHash("sha256").update(token).digest();
}

/** Best-effort client IP. On Vercel, x-forwarded-for is set by the platform. */
export async function clientIp(): Promise<string> {
  const forwarded = (await headers()).get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}

/** The stored form of a rate-limit key: its SHA-256, so emails and IPs never reach the database. */
export function rateLimitKeyHash(key: string): Buffer {
  return createHash("sha256").update(key, "utf8").digest();
}

/**
 * Fixed-window limit backed by app.hit_rate_limit_hashed; throws a friendly
 * AppError. The key is hashed here, before it leaves the app (drizzle/0013).
 */
export async function enforceRateLimit(key: string, windowSeconds: number, max: number) {
  const { rows } = await getDb().execute<{ ok: boolean }>(
    sql`select app.hit_rate_limit_hashed(${rateLimitKeyHash(key)}, ${windowSeconds}, ${max}) as ok`,
  );
  if (rows[0]?.ok !== true) {
    throw new AppError(
      "rate_limited",
      "That's a lot of requests. Wait a few minutes and try again.",
    );
  }
}
