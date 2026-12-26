import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { Client } from "pg";
import { ownerDatabaseUrl } from "../../src/db/migrate";
import { PUSH_BATCH_SIZE, SYNC_HEADER, SYNC_PROTOCOL, type Op } from "../../src/sync/protocol";

/**
 * A busy group to measure (ADR 0013): one signed-in person, five flatmates
 * without accounts, and 150 expenses over three months. Lighthouse then
 * loads that group's screen as the signed-in person.
 *
 *   sign-in    through the real screen (codes are read from the mail outbox,
 *              as the e2e tests do), so the session is a real one
 *   group      made in the database as that person, by the same function
 *              the "Create group" form calls
 *   expenses   pushed through the real sync endpoint, in batches
 *
 * Needs a running production server (`pnpm start`) with EMAIL_TRANSPORT=file.
 * Writes the session cookie and the group's path to .perf/session.json
 * (git-ignored; a throwaway account on a throwaway database).
 *
 * Usage: pnpm perf:seed
 */

const BASE = process.env.PERF_BASE_URL ?? "http://localhost:3000";
const OUTBOX = process.env.EMAIL_FILE_PATH ?? ".mail/outbox.jsonl";
const EXPENSES = 150;
const FLATMATES = ["Bilal", "Sana", "Hamza", "Zainab", "Omar"];
const THINGS = [
  "Groceries",
  "Electricity bill",
  "Gas bill",
  "Internet",
  "Chai and paratha",
  "Water bottles",
  "Cleaning supplies",
  "Pizza night",
  "Petrol",
  "Rent share",
];

async function latestCode(email: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const text = await readFile(OUTBOX, "utf8").catch(() => "");
    const code = text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { to: string; subject: string })
      .filter((m) => m.to === email)
      .at(-1)
      ?.subject.match(/^(\d{6}) /)?.[1];
    if (code) return code;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No code was sent to ${email}`);
}

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {}

  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: BASE });
  const page = await context.newPage();

  const email = `perf-${randomUUID().slice(0, 8)}@example.test`;
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email" }).fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await page.getByRole("textbox", { name: "Code" }).fill(await latestCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("textbox", { name: "Your name" }).fill("Ayesha");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "Your groups" }).waitFor();

  const session = (await (await page.request.get("/api/auth/get-session")).json()) as {
    user: { id: string };
  };
  const userId = session.user.id;

  const db = new Client({ connectionString: ownerDatabaseUrl(process.env) });
  await db.connect();
  let groupId: string;
  const memberIds: string[] = [];
  try {
    await db.query("begin");
    await db.query("select set_config('app.user_id', $1, true)", [userId]);
    groupId = (
      await db.query<{ id: string }>("select app.create_group($1, $2, null, 'PKR') as id", [
        "Flat 4B",
        "Ayesha",
      ])
    ).rows[0]!.id;
    for (const name of FLATMATES) {
      await db.query("select app.add_ghost_member($1, $2)", [groupId, name]);
    }
    memberIds.push(
      ...(
        await db.query<{ id: string }>("select id from group_members where group_id = $1", [
          groupId,
        ])
      ).rows.map((r) => r.id),
    );
    await db.query("commit");
  } finally {
    await db.end();
  }

  const today = new Date();
  const ops: Op[] = Array.from({ length: EXPENSES }, (_, i) => {
    const day = new Date(today);
    day.setUTCDate(day.getUTCDate() - Math.floor((i * 90) / EXPENSES));
    return {
      opId: randomUUID(),
      kind: "expense.save",
      input: {
        groupId,
        expenseId: randomUUID(),
        expectedVersion: null,
        description: THINGS[i % THINGS.length]!,
        // Rs 150 to Rs 12,000, in whole rupees.
        amount: (150 + ((i * 7919) % 11_851)) * 100,
        payerId: memberIds[i % memberIds.length]!,
        spentOn: day.toISOString().slice(0, 10),
        split: { type: "equal", members: memberIds },
      },
    };
  });
  for (let i = 0; i < ops.length; i += PUSH_BATCH_SIZE) {
    const res = await page.request.post(`/api/groups/${groupId}/sync`, {
      headers: { [SYNC_HEADER]: String(SYNC_PROTOCOL) },
      data: { ops: ops.slice(i, i + PUSH_BATCH_SIZE) },
    });
    const body = (await res.json()) as { results: { status: string }[] };
    const refused = body.results.filter((r) => r.status !== "ok");
    if (!res.ok() || refused.length) {
      throw new Error(`Push failed: ${res.status()} ${JSON.stringify(refused.slice(0, 3))}`);
    }
  }

  const cookie = (await context.cookies())
    .filter((c) => c.name.startsWith("hisaab"))
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  await browser.close();

  await mkdir(".perf", { recursive: true });
  await writeFile(
    ".perf/session.json",
    JSON.stringify({ cookie, groupPath: `/groups/${groupId}` }, null, 2),
  );
  console.warn(`Seeded /groups/${groupId}: ${memberIds.length} members, ${EXPENSES} expenses.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
