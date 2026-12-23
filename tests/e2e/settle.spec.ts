import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { newEmail, signIn } from "./helpers";

/**
 * M4 end to end: suggestions settle the group, recording one is two taps,
 * the WhatsApp reminder carries the right message, and a payment can be
 * edited (with history) and deleted, with balances following each step.
 */

async function addGhost(page: Page, name: string) {
  await page.getByRole("button", { name: "Add someone by name" }).click();
  await page.getByRole("textbox", { name: "Their name" }).fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("region", { name: "Members" }).getByText(name)).toBeVisible();
}

const myBalance = (page: Page) =>
  page.getByRole("region", { name: /^(You're owed|You owe|Your balance)$/ });

async function recordFirstSuggestion(page: Page) {
  await page.getByRole("button", { name: "Settle up" }).click();
  const settle = page.getByRole("dialog", { name: "Settle up" });
  await settle.getByRole("button", { name: "Record", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "Record a payment" });
  await expect(form.getByRole("textbox", { name: "Amount" })).toHaveValue("300");
  await form.getByRole("button", { name: "Record payment" }).click();
  await expect(form).toBeHidden();
}

test("settle up from suggestions, remind on WhatsApp, edit and delete a payment", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await signIn(page, newEmail("settle"), "Ayesha");
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Flat 4B");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat 4B" })).toBeVisible();
  await addGhost(page, "Hamza");
  await addGhost(page, "Bilal");

  // Ayesha pays Rs 900 for all three.
  await page.getByRole("button", { name: "Add expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add expense" });
  await sheet.getByRole("textbox", { name: "Description" }).fill("Groceries");
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill("900");
  await sheet.getByRole("button", { name: "Add expense" }).click();
  await expect(myBalance(page)).toContainText("Rs 600");

  // Two suggestions, each with a WhatsApp reminder for Ayesha to send.
  await page.getByRole("button", { name: "Settle up" }).click();
  const settle = page.getByRole("dialog", { name: "Settle up" });
  await expect(settle).toContainText("2 payments settle the whole group");
  await expect(settle.getByRole("listitem")).toHaveCount(2);
  const remind = settle.getByRole("link", { name: /Remind on WhatsApp/ }).first();
  const href = (await remind.getAttribute("href"))!;
  expect(href.startsWith("https://wa.me/?text=")).toBe(true);
  expect(decodeURIComponent(href.split("text=")[1]!)).toMatch(
    /^Hi (Hamza|Bilal)! A quick reminder from Hisaab: you owe me Rs 300 in "Flat 4B"\./,
  );
  expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);
  await settle.getByRole("button", { name: "Close" }).click();
  await expect(settle).toBeHidden();

  // Record both suggestions: everyone ends at zero.
  await recordFirstSuggestion(page);
  await expect(myBalance(page)).toContainText("Rs 300");
  await recordFirstSuggestion(page);
  await expect(myBalance(page)).toContainText("Everyone is settled up.");
  await expect(page.getByRole("button", { name: "Settle up" })).toHaveCount(0);

  // Edit one payment down to Rs 250: history shows it, Rs 50 is owed again.
  await page
    .getByRole("button", { name: /paid you/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { level: 1, name: /paid you/ })).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit payment" });
  await edit.getByRole("textbox", { name: "Amount" }).fill("250");
  await edit.getByRole("combobox", { name: "How (optional)" }).selectOption("jazzcash");
  await edit.getByRole("button", { name: "Save changes" }).click();
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText("Amount: Rs 300 → Rs 250");
  await expect(history).toContainText("How: not specified → JazzCash");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("link", { name: "← Back to group" }).click();
  await expect(myBalance(page)).toContainText("You're owed");
  await expect(myBalance(page)).toContainText("Rs 50");

  // Delete it: that person owes their Rs 300 again.
  await page
    .getByRole("button", { name: /paid you/ })
    .filter({ hasText: "JazzCash" })
    .click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete this payment?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat 4B" })).toBeVisible();
  await expect(myBalance(page)).toContainText("Rs 300");
});
