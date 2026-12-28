import { timingSafeEqual } from "node:crypto";
import { connection } from "next/server";

/**
 * POST /api/monitoring/drill: throws on purpose, to prove that an error on
 * the server reaches Sentry and fires the alert (ADR 0014, the M8 drill in
 * docs/runbooks/error-alert-drill.md).
 *
 * Off (404) unless ERROR_DRILL_TOKEN is set, and only with that token in
 * the `x-drill-token` header. Nothing about anyone's data is involved.
 */

class DrillError extends Error {
  constructor(id: string) {
    super(`Error alert drill ${id}`);
    this.name = "DrillError";
  }
}

function tokenMatches(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  await connection();
  const expected = process.env.ERROR_DRILL_TOKEN;
  if (!expected || expected.length < 32) return new Response(null, { status: 404 });
  if (!tokenMatches(request.headers.get("x-drill-token"), expected)) {
    return new Response(null, { status: 404 });
  }
  const id = new URL(request.url).searchParams.get("id")?.slice(0, 40) || "manual";
  // Caught by Next.js and passed to onRequestError (src/instrumentation.ts).
  throw new DrillError(id.replace(/[^\w-]/g, ""));
}
