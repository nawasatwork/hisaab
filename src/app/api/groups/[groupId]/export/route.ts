import { connection } from "next/server";
import { csvFileName, groupCsv } from "@/domain/export";
import { collectMyGroups } from "@/server/export";
import { enforceRateLimit, isUuid } from "@/server/groups";
import { getSessionUser } from "@/server/session";

/**
 * GET /api/groups/:id/export: the group's expenses and payments as CSV, for
 * a spreadsheet (ADR 0014). Members only (RLS); 404 for anyone else.
 */

const EXPORTS_PER_HOUR = 30;

export async function GET(_: Request, ctx: RouteContext<"/api/groups/[groupId]/export">) {
  await connection();
  const user = await getSessionUser();
  if (!user) return new Response(null, { status: 401 });
  const { groupId } = await ctx.params;
  if (!isUuid(groupId)) return new Response(null, { status: 404 });
  try {
    await enforceRateLimit(`export:csv:${user.id}`, 3600, EXPORTS_PER_HOUR);
  } catch {
    return new Response("Too many exports. Try again in an hour.", { status: 429 });
  }
  const [group] = await collectMyGroups(user.id, groupId);
  if (!group) return new Response(null, { status: 404 });
  return new Response(groupCsv(group), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${csvFileName(group.name)}"`,
      "Cache-Control": "no-store",
    },
  });
}
