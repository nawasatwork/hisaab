import { expect, test } from "@playwright/test";
import { addExpense, members, myBalance, twoMembers } from "./helpers";

/**
 * M6 "done when": losing the connection doesn't stop anyone. Changes made
 * offline show at once, marked as waiting, and are sent when the connection
 * returns. When two people change the same expense, the first edit wins and
 * the other person decides what to do with theirs (ADR 0012).
 *
 * Playwright's offline mode cuts the browser's network and fires the
 * browser's offline/online events, as a phone losing signal does.
 */

// Two people sign in per test.
test.describe.configure({ timeout: 120_000 });

const row = (page: import("@playwright/test").Page, name: RegExp) =>
  page.getByRole("region", { name: "Activity" }).getByRole("button", { name });

test("changes made offline show at once, then reach everyone when back online", async ({
  page,
  browser,
}) => {
  const { bilal } = await twoMembers(page, browser, "Murree weekend", "offline");
  // Bilal's joining has reached Ayesha's screen, so splits include him.
  await expect(members(page).getByText("Bilal", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add expense" }).first().click();
  await expect(
    page.getByRole("dialog", { name: "Add expense" }).getByRole("checkbox", { name: /Bilal/ }),
  ).toBeVisible();
  await page
    .getByRole("dialog", { name: "Add expense" })
    .getByRole("button", { name: "Close" })
    .click();
  await addExpense(page, "Petrol", "2000");
  await expect(row(bilal, /Petrol/)).toBeVisible();

  await page.context().setOffline(true);
  await expect(page.getByText(/You're offline/)).toBeVisible();

  // Added offline: on screen at once, counted in the balance, marked as waiting.
  await addExpense(page, "Chai", "300");
  await expect(
    page.getByText("Saved on this phone. It'll be sent when you're back online."),
  ).toBeVisible();
  await expect(row(page, /Chai/)).toContainText("Waiting to send");
  await expect(myBalance(page)).toContainText("Rs 1,150");
  await expect(page.getByText(/1 change saved on this phone/)).toBeVisible();
  // Nobody else has it yet.
  await expect(row(bilal, /Chai/)).toHaveCount(0);

  await page.context().setOffline(false);
  await expect(row(page, /Chai/)).not.toContainText("Waiting to send");
  await expect(page.getByText(/You're offline/)).toBeHidden();
  // It reached the server, and Bilal's open screen.
  await expect(row(bilal, /Chai/)).toBeVisible();
  await expect(myBalance(bilal)).toContainText("Rs 1,150");

  // And it's really saved: a fresh load from the server shows it.
  await page.reload();
  await expect(row(page, /Chai/)).toBeVisible();
  await expect(row(page, /Chai/)).not.toContainText("Waiting to send");
});

test("first edit wins; the person whose edit was refused can make it again", async ({
  page,
  browser,
}) => {
  const { bilal, bilalContext } = await twoMembers(page, browser, "Office lunch", "conflict");
  await addExpense(page, "Lunch", "1000");
  await expect(row(bilal, /Lunch/)).toBeVisible();

  // Bilal loses signal and edits the amount. Without a connection, tapping
  // the row opens the editor on what's on the phone.
  await bilalContext.setOffline(true);
  await row(bilal, /Lunch/).click();
  const bilalEdit = bilal.getByRole("dialog", { name: "Edit expense" });
  await bilalEdit.getByRole("textbox", { name: "Amount", exact: true }).fill("1200");
  await bilalEdit.getByRole("button", { name: "Save changes" }).click();
  await expect(bilalEdit).toBeHidden();
  await expect(row(bilal, /Lunch/)).toContainText("Waiting to send");

  // Meanwhile Ayesha, online, edits it first.
  await row(page, /Lunch/).click();
  await page.getByRole("button", { name: "Edit" }).click();
  const ayeshaEdit = page.getByRole("dialog", { name: "Edit expense" });
  await ayeshaEdit.getByRole("textbox", { name: "Amount", exact: true }).fill("1500");
  await ayeshaEdit.getByRole("button", { name: "Save changes" }).click();
  await expect(ayeshaEdit).toBeHidden();
  await page.getByRole("link", { name: "← Back to group" }).click();

  // Bilal is back: his edit is refused, nothing is overwritten, and he's told.
  await bilalContext.setOffline(false);
  await expect(bilal.getByText(/Your edit to .Lunch. wasn't saved/)).toBeVisible();
  await expect(row(bilal, /Lunch/)).toContainText("Rs 1,500");
  await expect(row(bilal, /Lunch/)).not.toContainText("Waiting to send");

  // He makes his change again, on top of Ayesha's version.
  await bilal.getByRole("button", { name: "Make my change again" }).click();
  const redo = bilal.getByRole("dialog", { name: "Edit expense" });
  await expect(redo.getByRole("textbox", { name: "Amount", exact: true })).toHaveValue("1200");
  await redo.getByRole("button", { name: "Save changes" }).click();
  await expect(redo).toBeHidden();
  await expect(bilal.getByText(/Your edit to .Lunch. wasn't saved/)).toBeHidden();
  await expect(row(bilal, /Lunch/)).toContainText("Rs 1,200");
  // Ayesha's screen follows.
  await expect(row(page, /Lunch/)).toContainText("Rs 1,200");
});
