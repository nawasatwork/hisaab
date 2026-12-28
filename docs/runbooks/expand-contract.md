# Runbook: changing the schema without downtime (expand, then contract)

ADR 0014. On Vercel, `pnpm db:migrate` runs during the **build**, while the previous deployment is still serving everyone. Then the new deployment is promoted. So for a few minutes the **old code runs against the new schema**, and every migration must keep the live code working. Phones add a second reason: an open app can run old JavaScript for hours (ADR 0013's update bar), and the database functions it calls must still exist.

The rule: never rename or remove what the live release uses, in the same release that stops using it.

1. **Expand:** add the new thing next to the old (column, table, function). Keep both in step while both releases run: write to both, or a trigger that copies. Backfill what already exists.
2. **Switch:** the app uses only the new thing. Ships in the same release as the expand, or later.
3. **Contract:** remove the old thing, in a **later** release, once no deployment (and no open phone) uses it.

Never edit a migration that has run in production; add a new one.

## The real example: hashed rate-limit keys (M8)

Why: `internal.rate_limits` keyed counters by text like `otp:email:<address>`, so emails and IPs sat in the database in plain text for up to a day (security finding F4).

| Step     | Where                                         | What                                                                                                                                                                                            |
| -------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expand   | `drizzle/0013_rate_limit_key_hash_expand.sql` | New table `internal.rate_limit_hits` keyed by a SHA-256; new function `app.hit_rate_limit_hashed`; a trigger copies every write of the old function into the new table; open windows backfilled |
| Switch   | `src/server/groups.ts` (same release)         | `enforceRateLimit` hashes the key in the app and calls the new function, so the plain key never leaves the app                                                                                  |
| Contract | `0014`, the **next** release                  | Drop the trigger, the old function and the old table; account deletion forgets only the hashed counter                                                                                          |

What would have gone wrong in one step: the build migrates first, so a migration that replaced `app.hit_rate_limit` would break sign-in on the live deployment until promotion. The local e2e run showed exactly that, with the new code against the old schema: `function app.hit_rate_limit_hashed does not exist`, and no sign-in code sent.

Why the trigger and the backfill: without them a deploy would reset everyone's counters. Someone at their limit would get a fresh window just because we shipped. `tests/integration/rate-limit-hash.test.ts` checks that both releases share one count.

### Log

| Step     | Release      | Deployed  | Checked                                     |
| -------- | ------------ | --------- | ------------------------------------------- |
| Expand   | M8 PR        | _pending_ | integration tests; sign-in works on preview |
| Contract | follow-up PR | _pending_ | after the M8 release has been live          |
