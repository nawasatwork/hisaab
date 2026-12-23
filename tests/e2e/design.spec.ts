import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  // Print a readable summary on failure instead of a giant object diff.
  const summary = results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
  );
  expect(summary).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test(`/design has no axe violations in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/design");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expectNoAxeViolations(page);
  });
}

test("a stored theme applies before first paint (no flash)", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("hisaab-theme", "dark"));
  // Record data-theme the moment <body> exists: before React and before paint.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (document.body) {
        (window as unknown as { __firstTheme: string | null }).__firstTheme =
          document.documentElement.getAttribute("data-theme");
        observer.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/design");
  const first = await page.evaluate(
    () => (window as unknown as { __firstTheme: string | null }).__firstTheme,
  );
  expect(first).toBe("dark");
});

test("theme switcher persists the choice", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/design");
  await page.getByText("Dark", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
});

test("reduced-motion switch marks the document and is announced as a switch", async ({ page }) => {
  await page.goto("/design");
  const toggle = page.getByRole("switch", { name: "Reduce motion" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced");
});

test("dialog traps focus, closes on Esc and returns focus", async ({ page }) => {
  await page.goto("/design");
  const opener = page.getByRole("button", { name: "Open dialog" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Delete this group?" });
  await expect(dialog).toBeVisible();
  // Tab around: focus never reaches page content behind the dialog. (Chrome
  // lets Tab step out to its own toolbar, where activeElement is <body>; that is
  // the platform's modal behaviour, not a leak.)
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    const where = await dialog.evaluate((d) =>
      d.contains(document.activeElement)
        ? "dialog"
        : document.activeElement === document.body
          ? "browser"
          : "page",
    );
    expect(where).not.toBe("page");
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("sheet opens and closes with its Close button", async ({ page }) => {
  await page.goto("/design");
  await page.getByRole("button", { name: "Open sheet" }).click();
  const sheet = page.getByRole("dialog", { name: "Add expense" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
});

test("deleting a row offers Undo in an announced toast", async ({ page }) => {
  await page.goto("/design");
  const row = page.getByRole("button", { name: /Groceries/ });
  // Keyboard path: actions follow the row in tab order and slide into view on focus.
  await row.focus();
  await page.keyboard.press("Tab"); // Settle
  await page.keyboard.press("Tab"); // Delete
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "Groceries" })
      .getByRole("button", { name: "Delete", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Deleted “Groceries”");
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /Groceries/ })).toHaveCount(1);
});
