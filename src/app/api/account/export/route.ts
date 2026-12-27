import { connection } from "next/server";
import { exportJson } from "@/domain/export";
import { collectMyGroups } from "@/server/export";
import { enforceRateLimit } from "@/server/groups";
import { getSessionUser } from "@/server/session";

/**
 * GET /api/account/export: everything you can see, as one JSON file
 * (ADR 0014). Signed-in only; limited, because it reads every group.
 */

const EXPORTS_PER_HOUR = 10;

export async function GET() {
  await connection();
  const user = await getSessionUser();
  if (!user) return new Response(null, { status: 401 });
  try {
    await enforceRateLimit(`export:json:${user.id}`, 3600, EXPORTS_PER_HOUR);
  } catch {
    return new Response("Too many exports. Try again in an hour.", { status: 429 });
  }
  const groups = await collectMyGroups(user.id);
  const body = JSON.stringify(
    exportJson({ name: user.name, email: user.email }, groups, new Date()),
    null,
    2,
  );
  const day = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="hisaab-export-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
