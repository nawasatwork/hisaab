/**
 * What the service worker keeps, and for how long (ADR 0013). Shared by the
 * worker (src/pwa/sw.ts), the page side (src/pwa/client.ts) and the tests,
 * so the rules live in one place.
 *
 * Three caches:
 *
 *   shell   the "needs a connection" page and its files, saved at install
 *   static  /_next/static files: their names change with their content, so
 *           a saved copy is never wrong, only unused
 *   pages   screens you've opened (your groups, each group), saved as HTML.
 *           They hold your data, so sign-out deletes them.
 *
 * The version number in a name is the cache's format, not the release:
 * releases share caches, and an update never empties them.
 */

export const CACHE = {
  shell: "hisaab-shell-v1",
  static: "hisaab-static-v1",
  pages: "hisaab-pages-v1",
} as const;

export const OFFLINE_PATH = "/offline";

/** Older static files are dropped beyond this many: several releases' worth. */
export const STATIC_LIMIT = 400;

/** A saved screen younger than this isn't fetched again just because you came back to it. */
export const PAGE_FRESH_MS = 10 * 60 * 1000;

/**
 * How long a page load waits for the network before showing the saved copy.
 * It only matters on a connection that's there but not answering: with no
 * connection at all, the request fails at once. Long enough for a cold
 * start on 3G (the first request after the free database sleeps measured
 * ~2 s), short enough that a dead connection doesn't feel like a hang.
 */
export const NAVIGATION_TIMEOUT_MS = 6000;

/** The header a saved screen carries, saying when it was saved (ms since epoch). */
export const SAVED_AT_HEADER = "x-hisaab-saved-at";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SAVED_SCREENS = [new RegExp(`^/groups$`), new RegExp(`^/groups/${UUID}$`, "i"), /^\/$/];

/**
 * The cache key for a screen that's saved for offline use, or null for one
 * that isn't. Saved: your groups, each group, and the home page. Not saved:
 * settings, invites, sign-in, expense details (offline, a row opens the
 * editor from the phone's copy instead).
 */
export function savedScreenKey(pathname: string): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return SAVED_SCREENS.some((re) => re.test(path)) ? path : null;
}

/** A file from the build whose name includes a hash of its content. */
export function isBuildFile(url: URL, origin: string): boolean {
  return url.origin === origin && url.pathname.startsWith("/_next/static/");
}

/** The build files a page's HTML refers to (scripts, styles, fonts), so they can be saved with it. */
export function buildFilesIn(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/["'(](\/_next\/static\/[^"'()\s\\]+)/g)) {
    found.add(match[1]!);
  }
  return [...found];
}

/**
 * Whether a response to a page load is a screen worth saving: a real,
 * complete page for this user. Not a redirect (signed out), not an error
 * (not a member any more), not a copy that came from a cache.
 */
export function isSavable(response: Response): boolean {
  return (
    response.status === 200 &&
    response.type === "basic" &&
    !response.redirected &&
    (response.headers.get("content-type") ?? "").includes("text/html")
  );
}

/**
 * Whether a response says the saved copy must go: signed out (a redirect to
 * sign-in) or no longer allowed (not found). Server errors keep the copy:
 * they say nothing about you.
 */
export function revokesSavedCopy(response: Response): boolean {
  return (
    response.type === "opaqueredirect" ||
    response.redirected ||
    response.status === 401 ||
    response.status === 403 ||
    response.status === 404
  );
}

/** Messages from a page to the service worker. */
export type ToWorker =
  /** "I'm showing this screen, and I've loaded these build files": save what's missing. */
  | { type: "visited"; path: string; files: string[] }
  /** The person chose Refresh on "New version available". */
  | { type: "activate-update" };
