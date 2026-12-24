import { expect, test, type Browser, type Page, type WebSocketRoute } from "@playwright/test";
import { newEmail, signIn } from "./helpers";

/**
 * M5 "done when": changes from other members appear live, and after a lost
 * connection the screen catches up with each change exactly once. Runs
 * against the real real-time service in Cloudflare's local runtime.
 */

// Two people sign in per test, and the reconnect test waits out a real
// backoff (up to 30 s between attempts), so the default 30 s is too short.
test.describe.configure({ timeout: 120_000 });

const myBalance = (page: Page) =>
  page.getByRole("region", { name: /^(You're owed|You owe|Your balance)$/ });
const members = (page: Page) => page.getByRole("region", { name: "Members" });

/** Ayesha makes a group; Bilal joins it from his own browser. Both stay on the group screen. */
async function twoMembers(page: Page, browser: Browser, groupName: string) {
  await page.goto("/sign-in");
  await signIn(page, newEmail("live-ayesha"), "Ayesha");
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
  await signIn(bilal, newEmail("live-bilal"), "Bilal");
  await bilal.getByRole("button", { name: "Join group" }).click();
  await expect(bilal.getByRole("heading", { level: 1, name: groupName })).toBeVisible();
  return { bilal, bilalContext };
}

async function addExpense(page: Page, description: string, amount: string) {
  await page.getByRole("button", { name: "Add expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add expense" });
  await sheet.getByRole("textbox", { name: "Description" }).fill(description);
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill(amount);
  await sheet.getByRole("button", { name: "Add expense" }).click();
  await expect(sheet).toBeHidden();
}

test("changes from another member appear live, with who's viewing", async ({ page, browser }) => {
  const { bilal, bilalContext } = await twoMembers(page, browser, "Hunza trip");

  // Bilal joining reached Ayesha's open screen without a reload.
  await expect(members(page).getByText("Bilal", { exact: true })).toBeVisible();
  // Each sees the other has the group open.
  await expect(page.getByText("Bilal is viewing")).toBeVisible();
  await expect(bilal.getByText("Ayesha is viewing")).toBeVisible();

  // Ayesha adds an expense; Bilal's screen shows it and his new balance.
  await addExpense(page, "Biryani", "1000");
  await expect(bilal.getByRole("button", { name: /Biryani/ })).toBeVisible();
  await expect(myBalance(bilal)).toContainText("You owe");
  await expect(myBalance(bilal)).toContainText("Rs 500");
  await expect(bilal.getByRole("status").filter({ hasText: "Updated" })).toHaveCount(1);

  // Bilal leaves the screen: Ayesha no longer sees him viewing.
  await bilalContext.close();
  await expect(page.getByText("Bilal is viewing")).toBeHidden();
});

test("after a lost connection, the screen catches up with each change once", async ({
  page,
  browser,
}) => {
  const { bilal } = await twoMembers(page, browser, "Office lunch");
  await expect(page.getByText("Bilal is viewing")).toBeVisible();

  // Cut Bilal's socket and refuse new ones, as a dead connection would.
  let allowSockets = true;
  const open: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
  await bilal.routeWebSocket(/\/connect/, (ws) => {
    if (!allowSockets) return void ws.close({ code: 1011, reason: "test: offline" });
    open.push({ page: ws, server: ws.connectToServer() });
  });
  // Routing applies to new sockets: reconnect through it, then cut it.
  await bilal.reload();
  await expect(page.getByText("Bilal is viewing")).toBeVisible();
  allowSockets = false;
  for (const ws of open.splice(0)) {
    await ws.server.close({ code: 1000, reason: "test: connection lost" });
    await ws.page.close({ code: 1011, reason: "test: connection lost" });
  }
  await expect(page.getByText("Bilal is viewing")).toBeHidden();

  // Two changes while he's cut off: their nudges never reach him.
  await addExpense(page, "Tea", "300");
  await addExpense(page, "Samosas", "500");
  await expect(bilal.getByRole("button", { name: /Tea/ })).toHaveCount(0);

  // The connection comes back: he catches up, each change exactly once.
  allowSockets = true;
  await expect(bilal.getByRole("button", { name: /Tea/ })).toHaveCount(1, { timeout: 45_000 });
  await expect(bilal.getByRole("button", { name: /Samosas/ })).toHaveCount(1);
  await expect(myBalance(bilal)).toContainText("Rs 400");
  await expect(page.getByText("Bilal is viewing")).toBeVisible();
});

test("the health check confirms the service is reachable and the secrets match", async ({
  request,
}) => {
  const response = await request.get("/api/health?check=realtime");
  expect(response.ok()).toBe(true);
  expect((await response.json()).realtime).toBe("ok");
  // Without the check, it only says whether live updates are configured.
  expect((await (await request.get("/api/health")).json()).realtime).toBe("configured");
});
