import { connection } from "next/server";
import { prepareForward } from "@/monitoring/tunnel";
import { clientIp, enforceRateLimit } from "@/server/groups";
import { log } from "@/server/log";

/**
 * POST /api/monitoring: the browser's error reports, passed on to Sentry
 * after checking and scrubbing them (src/monitoring/tunnel.ts, ADR 0014).
 *
 * 404 when Sentry isn't configured. Limited per IP address, so one page in
 * a crash loop can't use up the free plan's monthly errors.
 */

/** Reports per IP per hour. */
const REPORTS_PER_HOUR = 30;

export async function POST(request: Request) {
  await connection();
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return new Response(null, { status: 404 });

  try {
    await enforceRateLimit(`monitoring:${await clientIp()}`, 3600, REPORTS_PER_HOUR);
  } catch {
    return new Response(null, { status: 429 });
  }

  const forward = prepareForward(await request.text(), dsn);
  if (!forward) return new Response(null, { status: 400 });

  try {
    const res = await fetch(forward.url, { method: "POST", body: forward.body as BodyInit });
    return new Response(null, { status: res.ok ? 200 : 502 });
  } catch (error) {
    log.warn("monitoring.forward.failed", {}, error);
    return new Response(null, { status: 502 });
  }
}
