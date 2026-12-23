import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Sign in with an email code, make a group, invite someone, join from a
 * second browser, leave. Codes are read from the file transport
 * (EMAIL_TRANSPORT=file), the way a person reads them from their inbox.
 */

const OUTBOX = path.resolve(process.env.EMAIL_FILE_PATH ?? ".mail/outbox.jsonl");

async function latestCode(email: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const text = await readFile(OUTBOX, "utf8").catch(() => "");
    const mine = text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { to: string; subject: string })
      .filter((m) => m.to === email);
    const code = mine.at(-1)?.subject.match(/^(\d{6}) /)?.[1];
    if (code) return code;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No code was sent to ${email}`);
}

const newEmail = (who: string) => `${who}-${randomUUID().slice(0, 8)}@example.test`;

async function signIn(page: Page, email: string, name: string) {
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByRole("textbox", { name: "Code" }).fill(await latestCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  // First sign-in: choose the name groups will see.
  await expect(page.getByRole("heading", { name: "What should we call you?" })).toBeVisible();
  await page.getByRole("textbox", { name: "Your name" }).fill(name);
  await page.getByRole("button", { name: "Continue" }).click();
}

test("signed-out visitors are sent to sign-in, and come back afterwards", async ({ page }) => {
  await page.goto("/groups");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fgroups/);
  await signIn(page, newEmail("back"), "Sana");
  await expect(page).toHaveURL(/\/groups$/);
  await expect(page.getByRole("heading", { name: "No groups yet" })).toBeVisible();
});

test("a wrong code is explained, and the right one still works", async ({ page }) => {
  const email = newEmail("typo");
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const code = await latestCode(email);
  const wrong = code === "000000" ? "111111" : "000000";
  await page.getByRole("textbox", { name: "Code" }).fill(wrong);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That code isn't right")).toBeVisible();
  await page.getByRole("textbox", { name: "Code" }).fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "What should we call you?" })).toBeVisible();
});

test("create a group, invite by link, join from another browser, leave", async ({
  page,
  browser,
}) => {
  // Ayesha makes a group.
  await page.goto("/sign-in");
  await signIn(page, newEmail("ayesha"), "Ayesha");
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Flat 4B");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat 4B" })).toBeVisible();

  // She adds Hamza, who hasn't signed up, and makes a group link.
  await page.getByRole("button", { name: "Add someone by name" }).click();
  await page.getByRole("textbox", { name: "Their name" }).fill("Hamza");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Not signed up yet")).toBeVisible();

  await page.getByRole("button", { name: "Invite people" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = (await page.locator("p.font-mono").textContent())!.trim();
  expect(link).toMatch(/\/join\/[A-Za-z0-9_-]{43}$/);

  // Bilal opens it in his own browser, signs in, and joins.
  const bilalContext = await browser.newContext();
  const bilal = await bilalContext.newPage();
  await bilal.goto(new URL(link).pathname);
  await expect(bilal.getByRole("heading", { name: "Flat 4B" })).toBeVisible();
  await expect(bilal.getByText("Ayesha invited you")).toBeVisible();
  await bilal.getByRole("link", { name: "Sign in to join" }).click();
  await signIn(bilal, newEmail("bilal"), "Bilal");
  await expect(bilal).toHaveURL(/\/join\//);
  await bilal.getByRole("button", { name: "Join group" }).click();
  await expect(bilal.getByRole("heading", { level: 1, name: "Flat 4B" })).toBeVisible();
  await expect(bilal.getByText("Ayesha", { exact: true })).toBeVisible();

  // Ayesha sees him, and the link shows one use.
  await page.reload();
  await expect(page.getByText("Bilal", { exact: true })).toBeVisible();
  await expect(page.getByText(/1 of 5 used/)).toBeVisible();

  // Bilal leaves; the group disappears from his list.
  await bilal.getByRole("button", { name: "Leave group" }).click();
  await bilal.getByRole("dialog").getByRole("button", { name: "Leave", exact: true }).click();
  await expect(bilal).toHaveURL(/\/groups$/);
  await expect(bilal.getByRole("heading", { name: "No groups yet" })).toBeVisible();

  // A direct visit now shows "not found", exactly as it would to a stranger.
  // (The status is 200: with partial prerendering the static shell is sent
  // before the streamed part decides; the content is what matters.)
  await bilal.goto(new URL(page.url()).pathname);
  await expect(bilal.getByRole("heading", { name: "Nothing here" })).toBeVisible();
  await expect(bilal.getByText("Flat 4B")).toHaveCount(0);
  await bilalContext.close();
});

test("a forged invite link is refused politely", async ({ page }) => {
  await page.goto(`/join/${"A".repeat(43)}`);
  await expect(page.getByRole("heading", { name: "This link doesn't work" })).toBeVisible();
});

test("sign-in and groups screens have no axe violations", async ({ page }) => {
  const scan = async () => {
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`),
    ).toEqual([]);
  };
  await page.goto("/sign-in");
  await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
  await scan();
  await signIn(page, newEmail("axe"), "Zainab");
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Axe check");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Axe check" })).toBeVisible();
  await scan();
});

test("codes can't be requested around the rate-limited server action", async ({ request }) => {
  const response = await request.post("/api/auth/email-otp/send-verification-otp", {
    data: { email: newEmail("bypass"), type: "sign-in" },
  });
  expect(response.status()).toBe(404);
});
