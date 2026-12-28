import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { addExpense, members, myBalance, twoMembers } from "./helpers";

/**
 * M8: data export (JSON and CSV) and account deletion, through the screens
 * people use. Deletion anonymizes (ADR 0014): the other member's balance
 * and history stay exactly as they were.
 */

test.describe.configure({ timeout: 120_000 });

async function download(page: Page, linkName: string | RegExp) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: linkName }).click(),
  ]);
  return { name: file.suggestedFilename(), text: await readFile((await file.path())!, "utf8") };
}

async function openAccount(page: Page) {
  await page.getByLabel(/^Account:/).click();
  await page.getByRole("link", { name: "Your data and account" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Your data and account" }),
  ).toBeVisible();
}

test("download your data, then delete your account", async ({ page, browser }) => {
  const { bilal } = await twoMembers(page, browser, "Export flat", "acct");
  await expect(members(page).getByText("Bilal", { exact: true })).toBeVisible();
  await addExpense(page, "=Groceries", "1000");
  await expect(myBalance(page)).toContainText("Rs 500");

  // Export as Ayesha: everything (JSON) and the group (CSV).
  await openAccount(page);
  const json = await download(page, "Everything (JSON)");
  expect(json.name).toMatch(/^hisaab-export-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(json.text);
  expect(data.format).toBe("hisaab-export-v1");
  expect(data.account.name).toBe("Ayesha");
  const group = data.groups.find((g: { name: string }) => g.name === "Export flat");
  expect(group.expenses).toEqual([
    expect.objectContaining({ description: "=Groceries", amountPaisa: 100000, paidBy: "Ayesha" }),
  ]);

  const csv = await download(page, "Export flat (CSV)");
  expect(csv.name).toBe("hisaab-export-flat.csv");
  // A description that looks like a formula is defused.
  expect(csv.text).toContain(",expense,'=Groceries,1000.00,PKR,Ayesha,,500.00");

  // Bilal deletes his account. He owes Rs 500, so he's told first.
  await openAccount(bilal);
  await bilal.getByRole("button", { name: "Delete account" }).click();
  const dialog = bilal.getByRole("dialog", { name: "Delete your account?" });
  await expect(dialog.getByRole("note").filter({ hasText: "Not settled yet" })).toContainText(
    "Export flat: you owe Rs 500",
  );
  const confirm = dialog.getByRole("button", { name: "Delete for good" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox", { name: /Type .delete. to confirm/ }).fill("delete");
  await confirm.click();
  await expect(bilal).toHaveURL(/\/$/);

  // He's signed out for good.
  await bilal.goto("/groups");
  await expect(bilal).toHaveURL(/\/sign-in/);

  // Ayesha's group: Bilal is "Former member", her balance hasn't moved.
  await page.goto("/groups");
  await page.getByRole("link", { name: /Export flat/ }).click();
  await expect(members(page).getByText("Bilal")).toHaveCount(0);
  await expect(myBalance(page)).toContainText("Rs 500");
  await expect(page.getByRole("button", { name: /=Groceries/ })).toBeVisible();
});

test("the export is only yours", async ({ request }) => {
  expect((await request.get("/api/account/export")).status()).toBe(401);
  expect(
    (await request.get("/api/groups/00000000-0000-4000-8000-000000000000/export")).status(),
  ).toBe(401);
});
