/**
 * Security headers for every response (ADR 0014, docs/security.md).
 *
 * Worked out at build time, because next.config's headers are fixed when
 * the app is built. That keeps the static pages static: a per-request
 * policy (nonces) would make every page render on the server (ADR 0014,
 * decision 3).
 *
 * Scripts need 'unsafe-inline': Next puts the page's data in inline scripts
 * that differ per request, so they can't be hashed in advance (checked with
 * Next's experimental SRI; see docs/security.md). Everything else is
 * limited to this site, plus the real-time service for its WebSocket.
 */

export type HeaderEnv = {
  /** "production" for `next build`. */
  NODE_ENV?: string;
  /** Set on Vercel builds. */
  VERCEL?: string;
  REALTIME_URL?: string;
};

/** The local real-time service the e2e tests start (playwright.config.ts). */
const LOCAL_REALTIME = "http://127.0.0.1:8787";

/** The WebSocket origin the browser may connect to, or null. */
export function realtimeSocketOrigin(env: HeaderEnv): string | null {
  const url = env.REALTIME_URL ?? (env.VERCEL ? undefined : LOCAL_REALTIME);
  if (!url) return null;
  const origin = new URL(url).origin;
  return origin.replace(/^http/, "ws");
}

export function contentSecurityPolicy(env: HeaderEnv): string {
  const dev = env.NODE_ENV !== "production";
  const socket = realtimeSocketOrigin(env);
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    // React needs eval only in development, for its error overlays.
    ["script-src", "'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    // Motion and the design system set style attributes.
    ["style-src", "'self'", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", "blob:"],
    ["font-src", "'self'"],
    ["connect-src", "'self'", ...(socket ? [socket] : [])],
    ["worker-src", "'self'"],
    ["manifest-src", "'self'"],
    ["frame-src", "'none'"],
    ["object-src", "'none'"],
    ["base-uri", "'none'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
    // Only where the site is served over HTTPS (not a local `next start`).
    ...(env.VERCEL ? [["upgrade-insecure-requests"] as [string]] : []),
  ];
  return directives.map((d) => d.join(" ")).join("; ");
}

export function securityHeaders(env: HeaderEnv): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(env) },
    // Two years, as browsers' preload lists ask. Ignored over plain HTTP (local).
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Invite links carry a token in the path; never send it to another site.
    { key: "Referrer-Policy", value: "no-referrer" },
    // For browsers that predate frame-ancestors.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
    },
  ];
}
