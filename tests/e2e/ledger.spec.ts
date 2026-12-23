import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { newEmail, signIn } from "./helpers";

/**
 * M3 end to end: add an expense, see balances, edit it (with history), use
 * an exact split with "left to assign", delete it. Amounts are checked
 * through the screen-reader text, which is what Amount promises to be exact.
 */

async function addGhost(page: Page, name: string) {
  await page.getByRole("button", { name: "Add someone by name" }).click();
  await page.getByRole("textbox", { name: "Their name" }).fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("listitem").filter({ hasText: name }).first()).toBeVisible();
}

const myBalance = (page: Page) =>
  page.getByRole("region", { name: /^(You're owed|You owe|Your balance)$/ });

test("add, edit and delete an expense; balances follow", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, newEmail("ledger"), "Ayesha");
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Flat 4B");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat 4B" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No expenses yet" })).toBeVisible();
  await addGhost(page, "Hamza");
  await addGhost(page, "Bilal");

  // Rs 900 for three, split equally: the preview shows Rs 300 each.
  await page.getByRole("button", { name: "Add expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add expense" });
  await sheet.getByRole("textbox", { name: "Description" }).fill("Groceries");
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill("900");
  await expect(sheet.getByRole("listitem").filter({ hasText: "Hamza" })).toContainText("Rs 300");
  expect((await new AxeBuilder({ page }).include("dialog[open]").analyze()).violations).toEqual([]);
  await sheet.getByRole("button", { name: "Add expense" }).click();

  await expect(myBalance(page)).toContainText("You're owed");
  await expect(myBalance(page)).toContainText("Rs 600");
  const row = page.getByRole("button", { name: /Groceries/ });
  await expect(row).toContainText("you lent");

  // Edit: Rs 1,200, now by exact amounts. "Left to assign" guides the split.
  await row.click();
  await expect(page.getByRole("heading", { level: 1, name: "Groceries" })).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense" });
  await edit.getByRole("textbox", { name: "Amount", exact: true }).fill("1200");
  await edit.getByText("Amounts", { exact: true }).click();
  await edit.getByRole("textbox", { name: "Amount for Hamza" }).fill("500");
  await expect(edit.getByText("Left to assign")).toBeVisible();
  await expect(edit.getByRole("paragraph").filter({ hasText: "Left to assign" })).toContainText(
    "Rs 700",
  );
  // Saving now is refused with an explanation, not silently. (The button is
  // aria-disabled, so press Enter in the field the way a keyboard user would.)
  await edit.getByRole("textbox", { name: "Amount for Hamza" }).press("Enter");
  await expect(edit.getByRole("alert")).toContainText("add up to the total");
  await edit.getByRole("textbox", { name: "Amount for Bilal" }).fill("300");
  await edit.getByRole("textbox", { name: "Amount for Ayesha (you)" }).fill("400");
  await expect(edit.getByText("Everything is assigned")).toBeVisible();
  await edit.getByRole("button", { name: "Save changes" }).click();

  // History shows both versions and what changed.
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText("You edited it");
  await expect(history).toContainText("Amount: Rs 900 → Rs 1,200");
  await expect(history).toContainText("Split equally → split by amounts");
  await expect(history).toContainText("You added it");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.getByRole("link", { name: "← Back to group" }).click();
  await expect(myBalance(page)).toContainText("Rs 800");
  await expect(page.getByRole("button", { name: /Groceries/ })).toContainText("edited");

  // Delete: the expense leaves the list and the balances, history remains.
  await page.getByRole("button", { name: /Groceries/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: "Delete this expense?" })
    .getByRole("button", {
      name: "Delete",
    })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Flat 4B" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No expenses yet" })).toBeVisible();
  await expect(myBalance(page)).toContainText("Your balance");
  await expect(myBalance(page)).toContainText("Rs 0");
});

test("a double-tapped save creates one expense", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page, newEmail("double"), "Sana");
  await page.getByRole("button", { name: "Make your first group" }).click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Trip");
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trip" })).toBeVisible();

  await page.getByRole("button", { name: "Add expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add expense" });
  await sheet.getByRole("textbox", { name: "Description" }).fill("Fuel");
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill("2500");
  // Two submits in the same tick, before the first can disable the button.
  await sheet.locator("form").evaluate((form: HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(page.getByRole("button", { name: /Fuel/ })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("button", { name: /Fuel/ })).toHaveCount(1);
});
