import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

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
