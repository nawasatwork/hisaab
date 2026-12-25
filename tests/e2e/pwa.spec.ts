import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { addExpense, newEmail, signIn, twoMembers } from "./helpers";

/**
 * M7 "done when": Hisaab installs, opens with no signal, and tells you when
 * a new version is out (ADR 0013). Also the reload step M6 left for the
 * app shell: go offline, add, reload, come back online, and it all syncs.
 */

test.describe.configure({ timeout: 120_000 });

const PAGES = "hisaab-pages-v1";

/** The service worker is in charge of this page (it claims pages on first install). */
async function workerInCharge(page: Page) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller), null, {
    timeout: 15_000,
  });
}

/** The service worker has a copy of this screen. */
async function screenSaved(page: Page, path: string) {
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ name, p }) =>
            !!(await (await caches.open(name)).match(new URL(p, location.origin).href)),
          { name: PAGES, p: path },
        ),
      { timeout: 15_000 },
    )
    .toBe(true);
}

const row = (page: Page, name: RegExp) =>
  page.getByRole("region", { name: "Activity" }).getByRole("button", { name });

test("is installable: manifest, icons and the links phones look for", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);

  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({
    name: "Hisaab",
    start_url: "/groups",
    display: "standalone",
  });
  const purposes = new Set<string>();
  for (const icon of manifest.icons as { src: string; sizes: string; purpose: string }[]) {
    const res = await request.get(icon.src);
    expect(res.status(), icon.src).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/png");
    purposes.add(`${icon.sizes} ${icon.purpose}`);
  }
  expect([...purposes]).toEqual(
    expect.arrayContaining(["192x192 any", "512x512 any", "512x512 maskable"]),
  );

  // The worker registers and takes charge on the first visit.
  await workerInCharge(page);
  const sw = await request.get("/sw.js");
  expect(sw.headers()["cache-control"]).toContain("no-cache");
});

test("opens with no signal: saved screens work, others say they need a connection", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await signIn(page, newEmail("pwa"), "Sana");
  await workerInCharge(page);
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Hunza trip");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Hunza trip" })).toBeVisible();
  const groupPath = new URL(page.url()).pathname;
  await addExpense(page, "Jeep hire", "9000");

  // Opened by tapping, not by loading: the page tells the worker to save it.
  await screenSaved(page, groupPath);
  await page.getByRole("link", { name: "Hisaab" }).click();
  await expect(page.getByRole("heading", { name: "Your groups" })).toBeVisible();
  await screenSaved(page, "/groups");

  await page.context().setOffline(true);

  // Like opening the app from the home screen with no signal.
  await page.goto("/groups");
  await expect(page.getByRole("link", { name: /Hunza trip/ })).toBeVisible();
  await page.getByRole("link", { name: /Hunza trip/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Hunza trip" })).toBeVisible();
  // The expense comes from the phone's copy (M6).
  await expect(row(page, /Jeep hire/)).toBeVisible();

  // A screen that was never saved: a clear message, not the browser's error page.
  await page.goto(`${groupPath}/expenses/${randomUUID()}`);
  await expect(page.getByRole("heading", { name: "This screen needs a connection" })).toBeVisible();
  await page.getByRole("link", { name: "Your groups" }).click();
  await expect(page.getByRole("link", { name: /Hunza trip/ })).toBeVisible();
});

test("offline: add, reload, come back online, and it reaches everyone", async ({
  page,
  browser,
}) => {
  const { bilal } = await twoMembers(page, browser, "Gilgit flat", "pwa-reload");
  const groupPath = new URL(page.url()).pathname;
  await workerInCharge(page);
  await screenSaved(page, groupPath);

  await page.context().setOffline(true);
  await addExpense(page, "Gas bill", "1800");
  await expect(row(page, /Gas bill/)).toContainText("Waiting to send");

  // The reload is answered by the saved screen; the change is still waiting.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Gilgit flat" })).toBeVisible();
  await expect(row(page, /Gas bill/)).toContainText("Waiting to send");
  await expect(row(bilal, /Gas bill/)).toHaveCount(0);

  await page.context().setOffline(false);
  await expect(row(page, /Gas bill/)).not.toContainText("Waiting to send");
  await expect(row(bilal, /Gas bill/)).toBeVisible();
});

test("a new release shows 'New version available'; Refresh switches to it", async ({ page }) => {
  await page.goto("/");
  await workerInCharge(page);

  // Each build stamps its release into the worker, so a deploy changes its
  // bytes, which is how browsers notice a new release.
  expect(await readFile("public/sw.js", "utf8")).toMatch(
    /^\/\* Hisaab service worker, release \S+ \*\//,
  );

  // Playwright can't intercept the browser's own check of /sw.js, so stand
  // in for a deploy differently: the same worker at a new address, which
  // browsers also treat as a new release. It installs, then waits.
  await page.evaluate(() =>
    navigator.serviceWorker.register("/sw.js?release=next", { scope: "/" }),
  );

  const toast = page.getByRole("status").filter({ hasText: "New version available" });
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await Promise.all([
    page.waitForEvent("load"),
    toast.getByRole("button", { name: "Refresh" }).click(),
  ]);
  // The page reloaded under the new release. (Not checked: whether anything
  // waits afterwards. The reloaded page registers plain /sw.js again, a
  // different address from this stand-in, which a real deploy never does.)
  await workerInCharge(page);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? "")).toMatch(
    /\/sw\.js\?release=next$/,
  );
});
