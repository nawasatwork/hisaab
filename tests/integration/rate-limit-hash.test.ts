import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { call, closePools, owner, sqlState } from "./db-helpers";

/**
 * M8's expand-then-contract example (drizzle/0013, docs/runbooks/
 * expand-contract.md): rate-limit keys move to a hashed table without a
 * moment where either the old or the new release miscounts.
 */

afterAll(closePools);

const hash = (key: string) => createHash("sha256").update(key, "utf8").digest();

async function stored(key: string) {
  const { rows } = await owner.query<{ count: number }>(
    "select count from internal.rate_limit_hits where key_hash = $1",
    [hash(key)],
  );
  return rows[0]?.count ?? null;
}

describe("hashed rate limits (expand)", () => {
  it("the new function counts by hash and never stores the key itself", async () => {
    const key = `otp:email:${randomUUID()}@example.test`;
    expect(await call(null, "hit_rate_limit_hashed", hash(key), 600, 2)).toBe(true);
    expect(await call(null, "hit_rate_limit_hashed", hash(key), 600, 2)).toBe(true);
    expect(await call(null, "hit_rate_limit_hashed", hash(key), 600, 2)).toBe(false);
    expect(await stored(key)).toBe(3);
    const { rows } = await owner.query(
      "select 1 from internal.rate_limit_hits where encode(key_hash, 'escape') like '%example.test%'",
    );
    expect(rows).toHaveLength(0);
  });

  it("refuses anything that isn't a SHA-256 hash", async () => {
    expect(await sqlState(call(null, "hit_rate_limit_hashed", Buffer.from("raw"), 600, 2))).toBe(
      "HA422",
    );
  });

  it("during the rollout, old and new releases share one count", async () => {
    const key = `otp:email:${randomUUID()}@example.test`;
    // The previous release, still live, counts two hits the old way...
    await call(null, "hit_rate_limit", key, 600, 3);
    await call(null, "hit_rate_limit", key, 600, 3);
    expect(await stored(key)).toBe(2);
    // ...and the new release sees them: the third hit is allowed, the fourth isn't.
    expect(await call(null, "hit_rate_limit_hashed", hash(key), 600, 3)).toBe(true);
    expect(await call(null, "hit_rate_limit_hashed", hash(key), 600, 3)).toBe(false);
  });

  it("only the app role may call it", async () => {
    const { rows } = await owner.query<{ ok: boolean }>(
      "select has_function_privilege('hisaab_auth', 'app.hit_rate_limit_hashed(bytea, int, int)', 'execute') as ok",
    );
    expect(rows[0]!.ok).toBe(false);
  });
});
