import type { Instrumentation } from "next";

/**
 * Every error Next.js catches while rendering a page, running a route
 * handler or a server action goes to the log and to Sentry (ADR 0014).
 * Imported lazily, so a page that never fails never loads the reporter.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { log } = await import("@/server/log");
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String(error.digest)
      : undefined;
  await log.error(`${context.routeType} ${context.routePath}`, error, {
    method: request.method,
    routeType: context.routeType,
    route: context.routePath,
    digest,
  });
};
