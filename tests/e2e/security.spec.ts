import { expect, test, type Page } from "@playwright/test";
import { addExpense, twoMembers } from "./helpers";

/**
 * M8: the security headers are sent, and the Content-Security-Policy blocks
 * nothing the app itself needs, through the main flow: sign-in, a group with
 * a live connection, adding an expense, the design page, offline support.
 */

test.describe.configure({ timeout: 90_000 });

/** Every CSP violation the page reports, from its first script on. */
async function watchViolations(page: Page): Promise<string[]> {
  const found: string[] = [];
  await page.exposeFunction("__reportCsp", (v: string) => found.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __reportCsp: (v: string) => void }).__reportCsp(
        `${e.violatedDirective} blocked ${e.blockedURI || "inline"}`,
      );
    });
  });
  page.on("console", (m) => {
    if (m.type() === "error" && m.text().includes("Content Security Policy")) found.push(m.text());
  });
  return found;
}

test("sends the security headers", async ({ request }) => {
  for (const path of ["/", "/sign-in", "/offline"]) {
    const res = await request.get(path);
    const h = res.headers();
    expect(h["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"], path).toContain("object-src 'none'");
    expect(h["x-content-type-options"], path).toBe("nosniff");
    expect(h["referrer-policy"], path).toBe("no-referrer");
    expect(h["x-frame-options"], path).toBe("DENY");
    expect(h["strict-transport-security"], path).toContain("max-age=");
  }
});

test("the policy blocks nothing the app needs", async ({ page, browser }) => {
  const violations = await watchViolations(page);

  const { bilal } = await twoMembers(page, browser, "Policy check", "csp");
  const bilalViolations: string[] = [];
  bilal.on("console", (m) => {
    if (m.type() === "error" && m.text().includes("Content Security Policy"))
      bilalViolations.push(m.text());
  });

  // The session cookie: scripts can't read it, other sites' requests don't carry it.
  const session = (await page.context().cookies()).find((c) => /session_token$/.test(c.name));
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe("Lax");

  // The live connection to the real-time service is allowed.
  await expect(page.getByText("Bilal is viewing")).toBeVisible();
  await addExpense(page, "Samosa", "240");
  await expect(bilal.getByRole("button", { name: /Samosa/ })).toBeVisible();

  // The service worker registers and takes control.
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)), {
      timeout: 15_000,
    })
    .toBe(true);

  await page.goto("/design");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  expect(violations).toEqual([]);
  expect(bilalViolations).toEqual([]);

  // The watcher works: a request to another site is blocked and reported.
  await page.evaluate(() => fetch("https://example.com/").catch(() => {}));
  await expect.poll(() => violations.some((v) => v.includes("connect-src"))).toBe(true);
});
