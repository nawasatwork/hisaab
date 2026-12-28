"use server";

import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { toAppError } from "@/db/errors";
import { DEFAULT_CURRENCY, isCurrency, type Currency } from "@/domain/currency";
import { withUser } from "@/db/with-user";
import { serverEnv } from "@/env";
import { safeNext } from "@/lib/safe-next";
import { getAuth } from "./auth";
import { clientIp, enforceRateLimit, hashToken, isUuid, newInviteToken } from "./groups";
import { announceChange } from "./realtime";
import { getSessionUser, type SessionUser } from "./session";

/**
 * Server actions for groups, members and invites. Each one: re-checks the
 * session, applies a rate limit where abuse is plausible, calls one checked
 * database function (which does the authorization), and turns intentional
 * refusals into a message the UI can show.
 */

export type ActionResult<T = undefined> =
  ({ ok: true } & (T extends undefined ? object : { data: T })) | { ok: false; error: string };

const LIMITS = {
  createGroup: [3600, 20],
  addGhost: [3600, 60],
  createInvite: [3600, 30],
  redeemInvite: [600, 20],
} as const satisfies Record<string, readonly [number, number]>;

async function signedIn(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  return user;
}

async function run<T>(
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    const known = toAppError(error);
    if (known) return { ok: false, error: known.message };
    throw error; // a real failure: let the error boundary and logs see it
  }
}

const str = (form: FormData, key: string) => String(form.get(key) ?? "");

/* --------------------------------------------------------------- profile */

export async function saveName(_: unknown, form: FormData): Promise<ActionResult> {
  await signedIn();
  const name = str(form, "name").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 40) return { ok: false, error: "Use 1 to 40 characters." };
  await getAuth().api.updateUser({ body: { name }, headers: await headers() });
  redirect(safeNext(str(form, "next")));
}

export async function signOut(): Promise<void> {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/sign-in");
}

/* ---------------------------------------------------------------- groups */

export async function createGroup(_: unknown, form: FormData): Promise<ActionResult> {
  const user = await signedIn();
  const chosen = str(form, "currency") || DEFAULT_CURRENCY;
  if (!isCurrency(chosen)) return { ok: false, error: "Choose a currency from the list." };
  const currency: Currency = chosen;
  const result = await run(async () => {
    await enforceRateLimit(`group:create:${user.id}`, ...LIMITS.createGroup);
    return withUser(user.id, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`select app.create_group(${str(form, "name")}, ${user.name}, null, ${currency}) as id`,
      );
      return rows[0]!.id;
    });
  });
  if (!result.ok) return result;
  redirect(`/groups/${result.value}`);
}

async function groupCall(
  groupId: string,
  query: (userId: string) => Parameters<typeof withUser>[1],
): Promise<ActionResult> {
  const user = await signedIn();
  if (!isUuid(groupId)) return { ok: false, error: "Group not found." };
  const result = await run(() => withUser(user.id, query(user.id)));
  if (!result.ok) return result;
  announceChange(groupId, "members", user.id);
  revalidatePath(`/groups/${groupId}`);
  return { ok: true };
}

export async function renameGroup(groupId: string, _: unknown, form: FormData) {
  return groupCall(
    groupId,
    () => (tx) => tx.execute(sql`select app.rename_group(${groupId}, ${str(form, "name")})`),
  );
}

export async function addGhostMember(groupId: string, _: unknown, form: FormData) {
  const user = await signedIn();
  const limited = await run(() => enforceRateLimit(`ghost:add:${user.id}`, ...LIMITS.addGhost));
  if (!limited.ok) return limited;
  return groupCall(
    groupId,
    () => (tx) => tx.execute(sql`select app.add_ghost_member(${groupId}, ${str(form, "name")})`),
  );
}

export async function renameMember(groupId: string, memberId: string, _: unknown, form: FormData) {
  if (!isUuid(memberId)) return { ok: false as const, error: "Member not found." };
  return groupCall(
    groupId,
    () => (tx) => tx.execute(sql`select app.rename_member(${memberId}, ${str(form, "name")})`),
  );
}

export async function setMemberRole(groupId: string, memberId: string, role: "admin" | "member") {
  if (!isUuid(memberId)) return { ok: false as const, error: "Member not found." };
  // A server action's arguments come from the network, whatever their types say.
  if (role !== "admin" && role !== "member") return { ok: false as const, error: "Choose a role." };
  return groupCall(
    groupId,
    () => (tx) => tx.execute(sql`select app.set_member_role(${memberId}, ${role})`),
  );
}

export async function removeMember(groupId: string, memberId: string) {
  if (!isUuid(memberId)) return { ok: false as const, error: "Member not found." };
  return groupCall(groupId, () => (tx) => tx.execute(sql`select app.remove_member(${memberId})`));
}

export async function leaveGroup(groupId: string): Promise<ActionResult> {
  const result = await groupCall(
    groupId,
    () => (tx) => tx.execute(sql`select app.leave_group(${groupId})`),
  );
  if (!result.ok) return result;
  revalidatePath("/groups");
  redirect("/groups");
}

/* --------------------------------------------------------------- invites */

const INVITE_DURATIONS = { day: 86400, week: 7 * 86400, month: 30 * 86400 } as const;

export async function createInvite(
  groupId: string,
  options: { duration: keyof typeof INVITE_DURATIONS; maxUses: number; targetMemberId?: string },
): Promise<ActionResult<{ url: string }>> {
  const user = await signedIn();
  if (!isUuid(groupId)) return { ok: false, error: "Group not found." };
  const target = options.targetMemberId ?? null;
  if (target !== null && !isUuid(target)) return { ok: false, error: "Member not found." };
  const seconds = INVITE_DURATIONS[options.duration];
  if (!seconds) return { ok: false, error: "Choose how long the link lasts." };

  const { token, hash } = newInviteToken();
  const result = await run(async () => {
    await enforceRateLimit(`invite:create:${user.id}`, ...LIMITS.createInvite);
    await withUser(user.id, (tx) =>
      tx.execute(
        sql`select app.create_invite(${groupId}, ${hash}, ${seconds}, ${options.maxUses}, ${target}::uuid)`,
      ),
    );
  });
  if (!result.ok) return result;
  announceChange(groupId, "members", user.id);
  revalidatePath(`/groups/${groupId}`);
  // The token exists only in this response and in the link: the database
  // keeps its hash, so a lost link is replaced, never recovered.
  return { ok: true, data: { url: `${serverEnv().baseUrl}/join/${token}` } };
}

export async function revokeInvite(groupId: string, inviteId: string) {
  if (!isUuid(inviteId)) return { ok: false as const, error: "Invite not found." };
  return groupCall(groupId, () => (tx) => tx.execute(sql`select app.revoke_invite(${inviteId})`));
}

export async function redeemInvite(token: string): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(`/join/${token}`)}`);
  if (!user.name.trim()) redirect(`/welcome?next=${encodeURIComponent(`/join/${token}`)}`);
  const hash = hashToken(token);
  if (!hash) return { ok: false, error: "This invite link is invalid or has expired." };

  const result = await run(async () => {
    await enforceRateLimit(`invite:redeem:${user.id}`, ...LIMITS.redeemInvite);
    await enforceRateLimit(`invite:redeem-ip:${await clientIp()}`, 600, 60);
    return withUser(user.id, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`select app.redeem_invite(${hash}, ${user.name}) as id`,
      );
      return rows[0]!.id;
    });
  });
  if (!result.ok) {
    return {
      ok: false,
      error: result.error.startsWith("Invalid or expired")
        ? "This invite link is invalid or has expired. Ask for a new one."
        : result.error,
    };
  }
  announceChange(result.value, "members", user.id);
  revalidatePath("/groups");
  redirect(`/groups/${result.value}`);
}
