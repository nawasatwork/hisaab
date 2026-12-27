import { connection } from "next/server";
import { getPool } from "@/db/client";
import { serverEnv } from "@/env";
import { checkRealtime } from "@/server/realtime";
import { log } from "@/server/log";

/**
 * GET /api/health: is this deployment alive, which build is it, and can it
 * reach the database as the app role?
 *
 * Returns 503 if the database is unreachable, so uptime checks and the E2E
 * smoke test notice. Error details stay in the server log, never in the
 * response.
 *
 * `?check=realtime` also asks whether the real-time service is reachable and
 * accepts this deployment's signature (ADR 0011): one word, no URL or secret.
 */
export async function GET(request: Request) {
  // With Cache Components, a GET handler is prerendered unless it opts into
  // request time. A health check must always run live.
  await connection();

  const env = serverEnv();
  const started = performance.now();
  let dbOk = false;
  try {
    await getPool().query("SELECT 1");
    dbOk = true;
  } catch (error) {
    await log.error("health.database", error);
  }

  const dbLatencyMs = Math.round(performance.now() - started);
  const checkLive = new URL(request.url).searchParams.get("check") === "realtime";
  const realtime = checkLive ? await checkRealtime() : env.realtime ? "configured" : "off";

  return Response.json(
    {
      status: dbOk ? "ok" : "degraded",
      commit: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
      db: { ok: dbOk, latencyMs: dbLatencyMs },
      realtime,
    },
    { status: dbOk ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
