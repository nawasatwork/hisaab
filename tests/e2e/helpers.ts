import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Browser, type Page } from "@playwright/test";

/** Shared by the e2e specs: sign in the way a person does, reading the code from the outbox. */

const OUTBOX = path.resolve(process.env.EMAIL_FILE_PATH ?? ".mail/outbox.jsonl");

export async function latestCode(email: string): Promise<string> {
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

export const newEmail = (who: string) => `${who}-${randomUUID().slice(0, 8)}@example.test`;

export async function signIn(page: Page, email: string, name: string) {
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

export const myBalance = (page: Page) =>
  page.getByRole("region", { name: /^(You're owed|You owe|Your balance)$/ });
export const members = (page: Page) => page.getByRole("region", { name: "Members" });

/** Ayesha makes a group; Bilal joins it from his own browser. Both stay on the group screen. */
export async function twoMembers(page: Page, browser: Browser, groupName: string, prefix = "live") {
  await page.goto("/sign-in");
  await signIn(page, newEmail(`${prefix}-ayesha`), "Ayesha");
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill(groupName);
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: groupName })).toBeVisible();

  await page.getByRole("button", { name: "Invite people" }).click();
  await page.getByRole("button", { name: "Create link" }).click();
  const link = (await page.locator("p.font-mono").textContent())!.trim();
  await page
    .getByRole("dialog", { name: "Invite people" })
    .getByRole("button", { name: "Close" })
    .click();

  const bilalContext = await browser.newContext();
  const bilal = await bilalContext.newPage();
  await bilal.goto(new URL(link).pathname);
  await bilal.getByRole("link", { name: "Sign in to join" }).click();
  await signIn(bilal, newEmail(`${prefix}-bilal`), "Bilal");
  await bilal.getByRole("button", { name: "Join group" }).click();
  await expect(bilal.getByRole("heading", { level: 1, name: groupName })).toBeVisible();
  return { bilal, bilalContext };
}

export async function addExpense(page: Page, description: string, amount: string) {
  await page.getByRole("button", { name: "Add expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add expense" });
  await sheet.getByRole("textbox", { name: "Description" }).fill(description);
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill(amount);
  await sheet.getByRole("button", { name: "Add expense" }).click();
  await expect(sheet).toBeHidden();
}
