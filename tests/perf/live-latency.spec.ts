import { chromium, expect, test } from "@playwright/test";
import { addExpense, members, twoMembers } from "../e2e/helpers";

/**
 * How long until someone else's change is on your screen (M5's open
 * question): Ayesha saves an expense, and the clock stops when it appears on
 * Bilal's open group screen. That covers her save reaching the server, the
 * nudge through the real-time service, and Bilal's phone pulling the change.
 *
 * Both clocks are read inside the pages (same machine, same clock): her tap
 * on Save, and the moment the text lands in his page (a MutationObserver).
 * Bilal gets his own browser: Chromium slows timers on a page that isn't in
 * front to about once a second, which would measure that, not Hisaab.
 *
 * Local machine, production build, the real-time Worker in Cloudflare's
 * local runtime. Production adds the network between Pakistan and Singapore
 * (and Cloudflare's edge), which this doesn't include.
 */

test.describe.configure({ timeout: 300_000 });

const SAMPLES = 15;

test("live update delivery time", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  const otherBrowser = await chromium.launch();
  const { bilal } = await twoMembers(page, otherBrowser, "Latency check", "perf");
  await expect(members(page).getByText("Bilal", { exact: true })).toBeVisible();
  // Warm-up: first save, first pull, first render on both sides.
  await addExpense(page, "Warm-up", "100");
  await expect(bilal.getByText("Warm-up")).toBeVisible();

  // Bilal's page notes when each sample's text first appears.
  await bilal.evaluate(() => {
    const seen: Record<string, number> = {};
    (window as unknown as { __seen: typeof seen }).__seen = seen;
    new MutationObserver(() => {
      const now = Date.now();
      for (const match of document.body.innerText.matchAll(/Sample \d+/g)) seen[match[0]] ??= now;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });

  const times: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    const description = `Sample ${i}`;
    await page.getByRole("button", { name: "Add expense" }).first().click();
    const sheet = page.getByRole("dialog", { name: "Add expense" });
    await sheet.getByRole("textbox", { name: "Description" }).fill(description);
    await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill("250");
    const save = sheet.getByRole("button", { name: "Add expense" });
    // Her clock, read in her page at the moment of the tap.
    await save.evaluate((button) =>
      button.addEventListener(
        "click",
        () => ((window as unknown as { __tapped: number }).__tapped = Date.now()),
        { once: true, capture: true },
      ),
    );
    await save.click();
    await expect(bilal.getByText(description)).toBeVisible({ timeout: 30_000 });
    const tapped = await page.evaluate(() => (window as unknown as { __tapped: number }).__tapped);
    const landed = await bilal.evaluate(
      (d) => (window as unknown as { __seen: Record<string, number> }).__seen[d]!,
      description,
    );
    times.push(landed - tapped);
    await expect(sheet).toBeHidden();
  }
  await otherBrowser.close();

  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  console.warn(
    `Live update delivery (save → other screen), ${SAMPLES} samples: median ${at(0.5)} ms, p90 ${at(0.9)} ms, min ${sorted[0]} ms, max ${sorted.at(-1)} ms`,
  );
  console.warn(`All: ${times.join(", ")}`);
});
