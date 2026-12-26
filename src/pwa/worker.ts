import {
  CACHE,
  NAVIGATION_TIMEOUT_MS,
  OFFLINE_PATH,
  PAGE_FRESH_MS,
  SAVED_AT_HEADER,
  STATIC_LIMIT,
  buildFilesIn,
  isBuildFile,
  isSavable,
  revokesSavedCopy,
  savedScreenKey,
  type ToWorker,
} from "./rules";

/**
 * The service worker's behaviour (ADR 0013), with the browser passed in so
 * tests can run it in Node with fakes. src/pwa/sw.ts only wires these to
 * the worker's events.
 *
 *   page loads    saved screens: network first, the saved copy when the
 *                 network fails or doesn't answer in time; other screens:
 *                 network, else "needs a connection"
 *   build files   saved copy first (their content never changes), else
 *                 network, and keep a copy
 *   everything    else (API, sync, sign-in, real-time) is not touched
 */

export type WorkerDeps = {
  caches: CacheStorage;
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  origin: string;
  now: () => number;
  /** Resolves after `ms`. */
  sleep: (ms: number) => Promise<void>;
  skipWaiting: () => Promise<void>;
  claim: () => Promise<void>;
};

/** Keeps the worker alive until background work (saving a copy) finishes. */
export type WaitUntil = (work: Promise<unknown>) => void;

export function createWorker(deps: WorkerDeps) {
  const { caches, origin } = deps;
  const url = (path: string) => new URL(path, origin).toString();
  /** Screens being saved right now, so a "visited" message doesn't fetch the same page twice. */
  const saving = new Map<string, Promise<void>>();

  /* ------------------------------------------------------------ files */

  async function trimStatic() {
    const cache = await caches.open(CACHE.static);
    const keys = await cache.keys();
    // Cache keys come back oldest first: drop the oldest.
    const excess = keys.length - STATIC_LIMIT;
    for (const key of keys.slice(0, Math.max(0, excess))) await cache.delete(key);
  }

  async function saveBuildFiles(paths: string[]) {
    const cache = await caches.open(CACHE.static);
    const wanted = paths.map((p) => new URL(p, origin)).filter((u) => isBuildFile(u, origin));
    await Promise.all(
      wanted.map(async (file) => {
        if (await cache.match(file.toString())) return;
        try {
          const response = await deps.fetch(file.toString());
          if (response.ok) await cache.put(file.toString(), response);
        } catch {
          // Offline or gone: it'll be saved the next time it loads.
        }
      }),
    );
    await trimStatic();
  }

  async function buildFile(request: Request, waitUntil: WaitUntil): Promise<Response> {
    const cache = await caches.open(CACHE.static);
    const saved = await cache.match(request.url);
    if (saved) return saved;
    const response = await deps.fetch(request);
    if (response.ok && response.type === "basic") {
      waitUntil(cache.put(request.url, response.clone()).then(trimStatic));
    }
    return response;
  }

  /* ---------------------------------------------------------- screens */

  async function savedScreen(key: string): Promise<Response | undefined> {
    const cache = await caches.open(CACHE.pages);
    return cache.match(url(key));
  }

  async function offlinePage(): Promise<Response> {
    const cache = await caches.open(CACHE.shell);
    return (await cache.match(url(OFFLINE_PATH))) ?? Response.error();
  }

  function saveScreen(key: string, response: Response): Promise<void> {
    const work = (async () => {
      const html = await response.text();
      const headers = new Headers(response.headers);
      headers.set(SAVED_AT_HEADER, String(deps.now()));
      const cache = await caches.open(CACHE.pages);
      await cache.put(url(key), new Response(html, { status: 200, headers }));
      await saveBuildFiles(buildFilesIn(html));
    })()
      .catch(() => {
        // The connection dropped mid-page: keep the copy we had.
      })
      .finally(() => saving.delete(key));
    saving.set(key, work);
    return work;
  }

  /** Signed out: every saved screen goes. Not a member any more: that screen goes. */
  async function forget(key: string, response: Response) {
    if (response.type === "opaqueredirect" || response.redirected) {
      await caches.delete(CACHE.pages);
    } else {
      const cache = await caches.open(CACHE.pages);
      await cache.delete(url(key));
    }
  }

  function navigate(request: Request, target: URL, waitUntil: WaitUntil): Promise<Response> {
    const key = savedScreenKey(target.pathname);
    const network = deps.fetch(request).then((response) => {
      if (key && isSavable(response)) waitUntil(saveScreen(key, response.clone()));
      else if (key && revokesSavedCopy(response)) waitUntil(forget(key, response));
      return response;
    });

    if (!key) return network.catch(() => offlinePage());

    return new Promise<Response>((resolve) => {
      let settled = false;
      const settle = (response: Response) => {
        if (settled) return;
        settled = true;
        resolve(response);
      };
      network.then(settle, async () => {
        if (settled) return;
        settle((await savedScreen(key)) ?? (await offlinePage()));
      });
      // A connection that's there but not answering: show the saved copy
      // after a while, and let the network finish in the background so the
      // copy is fresh next time. With nothing saved, keep waiting.
      void deps.sleep(NAVIGATION_TIMEOUT_MS).then(async () => {
        if (settled) return;
        const saved = await savedScreen(key);
        if (saved) settle(saved);
      });
    });
  }

  /** The page says "I'm showing this": save it if we have no recent copy, plus the files it loaded. */
  async function visited(path: string, files: string[]) {
    await saveBuildFiles(files);
    const key = savedScreenKey(path);
    if (!key) return;
    await saving.get(key);
    const saved = await savedScreen(key);
    const savedAt = Number(saved?.headers.get(SAVED_AT_HEADER) ?? 0);
    if (deps.now() - savedAt < PAGE_FRESH_MS) return;
    try {
      const response = await deps.fetch(url(key), {
        credentials: "same-origin",
        redirect: "manual",
        headers: { accept: "text/html" },
      });
      if (isSavable(response)) await saveScreen(key, response);
      else if (revokesSavedCopy(response)) await forget(key, response);
    } catch {
      // Offline: the copy we have (if any) stays.
    }
  }

  /* ------------------------------------------------------- lifecycle */

  return {
    /** Save the "needs a connection" page and its files. If this fails, the browser tries again later. */
    async install() {
      const response = await deps.fetch(url(OFFLINE_PATH), { cache: "reload" });
      if (!response.ok) throw new Error(`Could not save ${OFFLINE_PATH}: ${response.status}`);
      const html = await response.clone().text();
      const shell = await caches.open(CACHE.shell);
      await shell.put(url(OFFLINE_PATH), response);
      await saveBuildFiles(buildFilesIn(html));
    },

    /** Drop caches of an older format, and look after open pages straight away. */
    async activate() {
      const current = new Set<string>(Object.values(CACHE));
      for (const name of await caches.keys()) {
        if (name.startsWith("hisaab-") && !current.has(name)) await caches.delete(name);
      }
      await deps.claim();
    },

    /** The response for a request, or null to let the browser handle it as if there were no worker. */
    handleFetch(
      request: Request,
      mode: RequestMode,
      waitUntil: WaitUntil,
    ): Promise<Response> | null {
      if (request.method !== "GET") return null;
      const target = new URL(request.url);
      if (target.origin !== origin) return null;
      if (mode === "navigate") return navigate(request, target, waitUntil);
      if (isBuildFile(target, origin)) return buildFile(request, waitUntil);
      return null;
    },

    async handleMessage(message: ToWorker): Promise<void> {
      if (message?.type === "visited") {
        const files = Array.isArray(message.files)
          ? message.files.filter((f) => typeof f === "string")
          : [];
        if (typeof message.path === "string") await visited(message.path, files);
      } else if (message?.type === "activate-update") {
        await deps.skipWaiting();
      }
    },
  };
}
