/**
 * Browser errors to Sentry (ADR 0014), at no cost until one happens.
 *
 * Listening is a few lines that ship with every page. Sentry's browser
 * library (about 25 KB compressed) is fetched only when there's an error to
 * send, so it never competes with the first render on a slow phone. If it
 * can't be fetched (offline), the report is dropped: the error is also in
 * the console, and the same bug will report again once online.
 *
 * Reports go through this site (/api/monitoring), which checks and
 * scrubs them before Sentry sees them.
 */

/** At most this many reports from one page load: a loop shouldn't spend the free quota. */
const MAX_REPORTS = 5;

let sent = 0;
const seen = new Set<string>();

function key(error: unknown): string {
  return error instanceof Error ? `${error.name}:${error.message}` : String(error);
}

/** Report an error caught in the browser. Safe to call anywhere; never throws. */
export function reportClientError(error: unknown, where: string): void {
  if (typeof window === "undefined" || process.env.NODE_ENV !== "production") return;
  const k = key(error);
  if (seen.has(k) || sent >= MAX_REPORTS) return;
  seen.add(k);
  sent++;
  import("./browser")
    .then(({ sendBrowserError }) => sendBrowserError(error, where))
    .catch(() => {});
}

/** Uncaught errors and rejected promises, from now on. Returns a function that stops listening. */
export function listenForErrors(): () => void {
  const onError = (e: ErrorEvent) => reportClientError(e.error ?? e.message, "window.error");
  const onRejection = (e: PromiseRejectionEvent) =>
    reportClientError(e.reason, "unhandledrejection");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
