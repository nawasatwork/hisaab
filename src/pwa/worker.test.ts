import { describe, expect, it } from "vitest";
import { CACHE, PAGE_FRESH_MS, SAVED_AT_HEADER, STATIC_LIMIT } from "./rules";
import { FakeCacheStorage, basic, html, opaqueRedirect } from "./testing/fake-caches";
import { createWorker } from "./worker";

const ORIGIN = "https://hisaab.test";
const GROUP = "/groups/0b6c3a52-7a4e-4f1e-9a43-2a8a8f1f2d10";
const OTHER_GROUP = "/groups/9f0e7c1b-1d2a-4c3b-8e4f-5a6b7c8d9e0f";
const u = (path: string) => new URL(path, ORIGIN).href;

const page = (title: string, files: string[] = []) =>
  `<!doctype html><title>${title}</title>${files.map((f) => `<script src="${f}"></script>`).join("")}`;

type Handler = (url: string, init?: RequestInit) => Promise<Response> | Response;

function setup(routes: Record<string, Handler> = {}) {
  const caches = new FakeCacheStorage();
  const calls: string[] = [];
  let now = 1_000_000;
  let wakeSleepers: (() => void)[] = [];
  const background: Promise<unknown>[] = [];
  const flags = { skipped: 0, claimed: 0 };
  let offline = false;

  const worker = createWorker({
    caches: caches.asCacheStorage(),
    origin: ORIGIN,
    now: () => now,
    sleep: () => new Promise<void>((resolve) => wakeSleepers.push(resolve)),
    skipWaiting: async () => void flags.skipped++,
    claim: async () => void flags.claimed++,
    fetch: async (input, init) => {
      const target =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(target);
      if (offline) throw new TypeError("Failed to fetch");
      const route = routes[new URL(target).pathname];
      if (!route) return basic("missing", { status: 404 });
      return route(target, init);
    },
  });

  const waitUntil = (work: Promise<unknown>) => void background.push(work);
  return {
    caches,
    calls,
    flags,
    worker,
    routes,
    setOffline: (value: boolean) => void (offline = value),
    advance: (ms: number) => void (now += ms),
    /** Fire the navigation timeout. */
    timeout: () => {
      const sleepers = wakeSleepers;
      wakeSleepers = [];
      sleepers.forEach((wake) => wake());
    },
    /** Everything the worker kept alive with waitUntil has finished. */
    settle: async () => {
      while (background.length) await background.shift();
    },
    navigate: (path: string) =>
      worker.handleFetch(new Request(u(path)), "navigate", waitUntil) as Promise<Response>,
    get: (path: string, mode: RequestMode = "no-cors") =>
      worker.handleFetch(new Request(u(path)), mode, waitUntil),
  };
}

describe("install", () => {
  it("saves the offline page and the files it needs", async () => {
    const t = setup({
      "/offline": () => html(page("Offline", ["/_next/static/chunks/a.js"])),
      "/_next/static/chunks/a.js": () => basic("a"),
    });
    await t.worker.install();
    expect(t.caches.urls(CACHE.shell)).toEqual([u("/offline")]);
    expect(t.caches.urls(CACHE.static)).toEqual([u("/_next/static/chunks/a.js")]);
  });

  it("fails (so the browser retries later) if the offline page can't be fetched", async () => {
    const t = setup({ "/offline": () => basic("down", { status: 503 }) });
    await expect(t.worker.install()).rejects.toThrow(/offline/);
  });
});

describe("opening a saved screen", () => {
  it("online: shows the network's page and keeps a dated copy with its files", async () => {
    const t = setup({
      [GROUP]: () => html(page("Flat 4B", ["/_next/static/chunks/g.js"])),
      "/_next/static/chunks/g.js": () => basic("g"),
    });
    const response = await t.navigate(GROUP);
    expect(await response.text()).toContain("Flat 4B");
    await t.settle();
    const saved = await (await t.caches.open(CACHE.pages)).match(u(GROUP));
    expect(await saved!.text()).toContain("Flat 4B");
    expect(saved!.headers.get(SAVED_AT_HEADER)).toBe("1000000");
    expect(t.caches.urls(CACHE.static)).toContain(u("/_next/static/chunks/g.js"));
  });

  it("offline: shows the saved copy", async () => {
    const t = setup({ [GROUP]: () => html(page("Flat 4B")) });
    await t.navigate(GROUP);
    await t.settle();
    t.setOffline(true);
    expect(await (await t.navigate(GROUP)).text()).toContain("Flat 4B");
  });

  it("offline with no copy: shows 'needs a connection'", async () => {
    const t = setup({ "/offline": () => html(page("Needs a connection")) });
    await t.worker.install();
    t.setOffline(true);
    expect(await (await t.navigate(OTHER_GROUP)).text()).toContain("Needs a connection");
  });

  it("a connection that doesn't answer: the saved copy after the timeout", async () => {
    let answer: (r: Response) => void = () => {};
    const t = setup({ [GROUP]: () => html(page("Old copy")) });
    await t.navigate(GROUP);
    await t.settle();
    t.routes[GROUP] = () => new Promise<Response>((resolve) => (answer = resolve));

    const pending = t.navigate(GROUP);
    await new Promise((r) => setTimeout(r, 0));
    t.timeout();
    expect(await (await pending).text()).toContain("Old copy");

    // The slow answer still arrives and refreshes the copy for next time.
    answer(html(page("New copy")));
    await new Promise((r) => setTimeout(r, 0));
    await t.settle();
    const saved = await (await t.caches.open(CACHE.pages)).match(u(GROUP));
    expect(await saved!.text()).toContain("New copy");
  });

  it("a slow connection with nothing saved: keeps waiting for the network", async () => {
    let answer: (r: Response) => void = () => {};
    const t = setup({ [GROUP]: () => new Promise<Response>((resolve) => (answer = resolve)) });
    const pending = t.navigate(GROUP);
    await new Promise((r) => setTimeout(r, 0));
    t.timeout();
    answer(html(page("Arrived")));
    expect(await (await pending).text()).toContain("Arrived");
  });
});

describe("forgetting saved screens", () => {
  it("signed out (a redirect): every saved screen goes", async () => {
    const t = setup({
      [GROUP]: () => html(page("A")),
      [OTHER_GROUP]: () => html(page("B")),
    });
    await t.navigate(GROUP);
    await t.navigate(OTHER_GROUP);
    await t.settle();
    t.routes[GROUP] = () => opaqueRedirect();
    await t.navigate(GROUP);
    await t.settle();
    expect(t.caches.urls(CACHE.pages)).toEqual([]);
  });

  it("not found (removed from the group): only that screen goes", async () => {
    const t = setup({
      [GROUP]: () => html(page("A")),
      [OTHER_GROUP]: () => html(page("B")),
    });
    await t.navigate(GROUP);
    await t.navigate(OTHER_GROUP);
    await t.settle();
    t.routes[GROUP] = () => html("Nothing here", { status: 404 });
    await t.navigate(GROUP);
    await t.settle();
    expect(t.caches.urls(CACHE.pages)).toEqual([u(OTHER_GROUP)]);
  });

  it("a server error keeps the copy: it says nothing about you", async () => {
    const t = setup({ [GROUP]: () => html(page("A")) });
    await t.navigate(GROUP);
    await t.settle();
    t.routes[GROUP] = () => html("Oops", { status: 500 });
    await t.navigate(GROUP);
    await t.settle();
    expect(t.caches.urls(CACHE.pages)).toEqual([u(GROUP)]);
  });
});

describe("screens that aren't saved", () => {
  it("are never stored, and show 'needs a connection' offline", async () => {
    const settings = `${GROUP}/settings`;
    const t = setup({
      "/offline": () => html(page("Needs a connection")),
      [settings]: () => html(page("Settings")),
    });
    await t.worker.install();
    expect(await (await t.navigate(settings)).text()).toContain("Settings");
    await t.settle();
    expect(t.caches.urls(CACHE.pages)).toEqual([]);
    t.setOffline(true);
    expect(await (await t.navigate(settings)).text()).toContain("Needs a connection");
  });
});

describe("build files", () => {
  it("are served from the copy once saved, without the network", async () => {
    const t = setup({ "/_next/static/chunks/x.js": () => basic("x") });
    expect(await (await t.get("/_next/static/chunks/x.js"))!.text()).toBe("x");
    await t.settle();
    t.setOffline(true);
    expect(await (await t.get("/_next/static/chunks/x.js"))!.text()).toBe("x");
    expect(t.calls).toHaveLength(1);
  });

  it(`keep at most ${STATIC_LIMIT}, dropping the oldest`, async () => {
    const t = setup({});
    for (let i = 0; i <= STATIC_LIMIT; i++) {
      t.routes[`/_next/static/chunks/${i}.js`] = () => basic(String(i));
      await t.get(`/_next/static/chunks/${i}.js`);
      await t.settle();
    }
    const urls = t.caches.urls(CACHE.static);
    expect(urls).toHaveLength(STATIC_LIMIT);
    expect(urls[0]).toBe(u("/_next/static/chunks/1.js"));
  });
});

describe("requests the worker leaves alone", () => {
  it("API, sync, other sites, and anything but GET", () => {
    const t = setup();
    const ignore = (request: Request) => t.worker.handleFetch(request, "cors", () => {});
    expect(ignore(new Request(u("/api/groups/x/sync")))).toBeNull();
    expect(ignore(new Request(u("/api/auth/session")))).toBeNull();
    expect(ignore(new Request("https://realtime.example/room"))).toBeNull();
    expect(ignore(new Request(u("/_next/static/chunks/a.js"), { method: "POST" }))).toBeNull();
    // An in-app navigation's data request isn't a page load: the router handles it.
    expect(ignore(new Request(`${u(GROUP)}?_rsc=abc`))).toBeNull();
  });
});

describe("a page reports a visit", () => {
  it("saves the screen and its files when there's no copy", async () => {
    const t = setup({
      [GROUP]: () => html(page("Flat 4B")),
      "/_next/static/chunks/motion.js": () => basic("m"),
    });
    await t.worker.handleMessage({
      type: "visited",
      path: GROUP,
      files: ["/_next/static/chunks/motion.js"],
    });
    expect(t.caches.urls(CACHE.pages)).toEqual([u(GROUP)]);
    expect(t.caches.urls(CACHE.static)).toEqual([u("/_next/static/chunks/motion.js")]);
  });

  it("doesn't fetch again while the copy is fresh, and does once it's old", async () => {
    const t = setup({ [GROUP]: () => html(page("Flat 4B")) });
    await t.worker.handleMessage({ type: "visited", path: GROUP, files: [] });
    await t.worker.handleMessage({ type: "visited", path: GROUP, files: [] });
    expect(t.calls.filter((c) => c === u(GROUP))).toHaveLength(1);
    t.advance(PAGE_FRESH_MS + 1);
    await t.worker.handleMessage({ type: "visited", path: GROUP, files: [] });
    expect(t.calls.filter((c) => c === u(GROUP))).toHaveLength(2);
  });

  it("ignores files from elsewhere and screens that aren't saved", async () => {
    const t = setup({});
    await t.worker.handleMessage({
      type: "visited",
      path: "/sign-in",
      files: ["https://evil.example/_next/static/x.js", "/api/secret"],
    });
    expect(t.calls).toEqual([]);
  });

  it("a redirect while saving (signed out) forgets every screen", async () => {
    const t = setup({ [GROUP]: () => html(page("A")) });
    await t.worker.handleMessage({ type: "visited", path: GROUP, files: [] });
    t.routes[OTHER_GROUP] = () => opaqueRedirect();
    await t.worker.handleMessage({ type: "visited", path: OTHER_GROUP, files: [] });
    expect(t.caches.urls(CACHE.pages)).toEqual([]);
  });
});

describe("updates", () => {
  it("activating drops caches of an older format, keeps others' caches, and takes over open pages", async () => {
    const t = setup();
    await t.caches.open("hisaab-pages-v0");
    await t.caches.open(CACHE.static);
    await t.caches.open("someone-elses-cache");
    await t.worker.activate();
    expect(await t.caches.keys()).toEqual([CACHE.static, "someone-elses-cache"]);
    expect(t.flags.claimed).toBe(1);
  });

  it("Refresh tells the waiting release to take over", async () => {
    const t = setup();
    await t.worker.handleMessage({ type: "activate-update" });
    expect(t.flags.skipped).toBe(1);
  });
});
