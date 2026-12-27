import { expect, test } from "@playwright/test";
import { E2E_DRILL_TOKEN, FAKE_SENTRY_URL } from "./monitoring-env";

/**
 * M8 "done when": an error alert fires end-to-end in a test. A real error,
 * on the server and in the browser, travels through the app's reporting
 * and arrives at Sentry's ingest endpoint (a stand-in here, so the test can
 * read what arrived). The production half, Sentry's alert email, is the
 * drill in docs/runbooks/error-alert-drill.md.
 */

const letters = () =>
  Array.from({ length: 10 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join(
    "",
  );

async function receivedContaining(text: string): Promise<string | undefined> {
  const res = await fetch(`${FAKE_SENTRY_URL}/received`);
  const all = (await res.json()) as string[];
  return all.find((e) => e.includes(text));
}

test("a server error reaches Sentry, scrubbed", async ({ request }) => {
  const id = letters();
  const res = await request.post(`/api/monitoring/drill?id=${id}`, {
    headers: { "x-drill-token": E2E_DRILL_TOKEN, cookie: "hisaab.session_token=should-not-leave" },
  });
  expect(res.status()).toBe(500);

  await expect
    .poll(() => receivedContaining(`Error alert drill ${id}`), { timeout: 15_000 })
    .toBeTruthy();
  const envelope = (await receivedContaining(`Error alert drill ${id}`))!;
  expect(envelope).toContain('"where":"route /api/monitoring/drill"');
  expect(envelope).not.toContain("should-not-leave");
});

test("the drill is off without the token", async ({ request }) => {
  expect((await request.post("/api/monitoring/drill")).status()).toBe(404);
  const wrong = await request.post("/api/monitoring/drill", {
    headers: { "x-drill-token": "x".repeat(E2E_DRILL_TOKEN.length) },
  });
  expect(wrong.status()).toBe(404);
});

test("a browser error reaches Sentry through the app, scrubbed", async ({ page }) => {
  const id = letters();
  await page.goto("/?from=secret-query");
  await page.evaluate((message) => {
    setTimeout(() => {
      throw new Error(message);
    });
  }, `Browser drill ${id} for ayesha@example.com`);

  await expect
    .poll(() => receivedContaining(`Browser drill ${id}`), { timeout: 15_000 })
    .toBeTruthy();
  const envelope = (await receivedContaining(`Browser drill ${id}`))!;
  expect(envelope).toContain('"runtime":"browser"');
  expect(envelope).not.toContain("ayesha@example.com");
  expect(envelope).not.toContain("secret-query");
  expect(envelope).not.toContain("hisaab.invalid");
});

test("the tunnel passes on only error reports", async ({ request }) => {
  const session = `{"dsn":"https://x@hisaab.invalid/0"}\n{"type":"session"}\n{"status":"ok"}`;
  expect((await request.post("/api/monitoring", { data: session })).status()).toBe(400);
});
