import { describe, expect, it } from "vitest";
import { buildFilesIn, isBuildFile, isSavable, revokesSavedCopy, savedScreenKey } from "./rules";
import { basic, html, opaqueRedirect } from "./testing/fake-caches";

const ID = "0b6c3a52-7a4e-4f1e-9a43-2a8a8f1f2d10";

describe("savedScreenKey", () => {
  it("saves your groups, each group and the home page", () => {
    expect(savedScreenKey("/groups")).toBe("/groups");
    expect(savedScreenKey("/groups/")).toBe("/groups");
    expect(savedScreenKey(`/groups/${ID}`)).toBe(`/groups/${ID}`);
    expect(savedScreenKey(`/groups/${ID.toUpperCase()}`)).toBe(`/groups/${ID.toUpperCase()}`);
    expect(savedScreenKey("/")).toBe("/");
  });

  it("doesn't save screens that need the server", () => {
    for (const path of [
      `/groups/${ID}/settings`,
      `/groups/${ID}/expenses/${ID}`,
      "/groups/not-a-uuid",
      "/sign-in",
      "/welcome",
      `/join/abc`,
      "/offline",
      "/api/health",
    ]) {
      expect(savedScreenKey(path), path).toBeNull();
    }
  });
});

describe("build files", () => {
  it("are this site's /_next/static files only", () => {
    const origin = "https://hisaab.test";
    expect(isBuildFile(new URL("/_next/static/chunks/a.js", origin), origin)).toBe(true);
    expect(isBuildFile(new URL("/_next/image?url=x", origin), origin)).toBe(false);
    expect(isBuildFile(new URL("https://cdn.example/_next/static/a.js"), origin)).toBe(false);
  });

  it("are found in a page's scripts, styles, preloads and inline CSS", () => {
    const page = `
      <link rel="stylesheet" href="/_next/static/css/app.css"/>
      <link rel="preload" as="font" href="/_next/static/media/geist.woff2" crossorigin=""/>
      <script src="/_next/static/chunks/main.js?dpl=abc" async=""></script>
      <style>@font-face{src:url(/_next/static/media/urdu.woff2)}</style>
      <script>self.__next_f.push([1,"\\"/_next/static/chunks/lazy.js\\""])</script>
      <script src="/_next/static/chunks/main.js?dpl=abc"></script>`;
    expect(buildFilesIn(page).sort()).toEqual(
      [
        "/_next/static/chunks/lazy.js",
        "/_next/static/chunks/main.js?dpl=abc",
        "/_next/static/css/app.css",
        "/_next/static/media/geist.woff2",
        "/_next/static/media/urdu.woff2",
      ].sort(),
    );
  });
});

describe("which responses are kept", () => {
  it("keeps a complete page for this user", () => {
    expect(isSavable(html("<p>ok</p>"))).toBe(true);
  });

  it("doesn't keep redirects, errors, non-pages or followed redirects", () => {
    expect(isSavable(opaqueRedirect())).toBe(false);
    expect(isSavable(html("no", { status: 404 }))).toBe(false);
    expect(isSavable(html("down", { status: 500 }))).toBe(false);
    expect(isSavable(basic("{}", { headers: { "content-type": "application/json" } }))).toBe(false);
    expect(isSavable(html("<p>sign in</p>", { redirected: true }))).toBe(false);
  });

  it("forgets the copy when signed out or no longer allowed, not on a server error", () => {
    expect(revokesSavedCopy(opaqueRedirect())).toBe(true);
    expect(revokesSavedCopy(html("", { redirected: true }))).toBe(true);
    expect(revokesSavedCopy(html("", { status: 404 }))).toBe(true);
    expect(revokesSavedCopy(html("", { status: 401 }))).toBe(true);
    expect(revokesSavedCopy(html("", { status: 500 }))).toBe(false);
    expect(revokesSavedCopy(html("", { status: 200 }))).toBe(false);
  });
});
