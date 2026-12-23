# Row-level security, roles and invites

Milestone M2. Decision records: [ADR 0007](../adr/0007-auth-library-and-sessions.md) (auth library, roles) and [ADR 0008](../adr/0008-authorization-model.md) (authorization model). The SQL is in `drizzle/0002_roles_rls_functions.sql`.

## 1. In plain words

The database itself decides who can see and change what, so a bug in app code can't leak someone else's group.

- **Three roles.**
  - The **owner** builds the schema. It only runs migrations; the app never connects as it.
  - **`hisaab_auth`** is what the sign-in library (Better Auth) connects as. It can touch only the `auth` schema: users, sessions, sign-in codes.
  - **`hisaab_app`** is what everything else connects as. It can't touch the `auth` schema at all.
- **Who's asking.** After the server checks the session cookie, it opens a transaction and tells Postgres the user id: `set_config('app.user_id', <id>, true)`. The `true` means "for this transaction only". When the transaction ends, the id is gone, so the next request on the same pooled connection starts anonymous.
- **Reading.** Every domain table has row-level security. Its policies say: you see a row only if you are an active member of that row's group. Ask for "all groups" and Postgres quietly returns only yours.
- **Writing.** `hisaab_app` can't INSERT, UPDATE or DELETE these tables at all. Instead it calls a few database functions (`create_group`, `redeem_invite`, …). They run with the owner's rights, but each one first checks who is asking and whether they're allowed.
- **Invites.** The link holds a long random token. The database stores only its SHA-256 hash. Redeeming locks the invite row, checks it, adds the member and counts the use, all in one transaction.
- **Ghost members.** Someone who hasn't signed up yet can still be added by name: a member row with no user. Later, a single-use invite lets that person claim the row, and their history comes with it.

## 2. Whiteboard version

```
 request ─► proxy.ts: cookie present?  (optimisation only: never the security check)
              │
              ▼
          page / action ─► Better Auth (as hisaab_auth) ─► auth.session ✓ → user id
              │
              ▼
          withUser(userId):  BEGIN
                             select set_config('app.user_id', userId, true)
                             … queries as hisaab_app …
                             COMMIT              ← app.user_id disappears here
              │
     ┌────────┴──────────────────────────┐
     ▼ reads                             ▼ writes
  RLS policy                          app.<function>()  SECURITY DEFINER
  USING app.is_member(group_id)          1. who? app.require_user()       → HA401
     │                                   2. allowed? require_member/admin → HA404/HA403
     ▼                                   3. change rows (as owner)
  only your groups' rows                 4. trigger: group still has an admin? → HA409

 Roles:   owner ── migrations only
          hisaab_auth ── auth.*            (+ app.hit_rate_limit)
          hisaab_app  ── SELECT public.* via RLS, EXECUTE app.*
```

**Invite redemption** (the race-safe part):

```
redeem_invite(hash):
  SELECT … FROM invites WHERE token_hash = hash FOR UPDATE   ← second redeemer waits here
  revoked? expired?                       → HA404 (same error for every failure)
  already an active member?               → return group (no use spent)
  use_count >= max_uses?                  → HA404
  claim ghost / rejoin / insert member
  use_count = use_count + 1
COMMIT                                    ← waiter wakes, re-reads, sees use_count = max → HA404
```

## 3. Invariants and the tests that prove them

All of these run against real Postgres 17, **connected as the real roles**: `tests/integration/rls.test.ts` and `invites.test.ts`.

| Invariant                                                                                                      | Test                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Every table in `public` has RLS enabled (a new table can't ship unprotected)                                   | "has row-level security enabled on every table in public"                                    |
| A non-member gets **zero rows from every table**                                                               | "gives a non-member zero rows from every table" (loops over all tables found in the catalog) |
| A signed-out connection gets zero rows from every table                                                        | "gives a signed-out connection zero rows…"                                                   |
| A member sees only their own groups, members and invites                                                       | "shows a member their group…"                                                                |
| Leaving removes access                                                                                         | "hides the group again once you leave"                                                       |
| `app.user_id` does not leak to the next transaction on a pooled connection                                     | "does not carry app.user_id over…"                                                           |
| `hisaab_app` has no INSERT/UPDATE/DELETE on domain tables, and direct writes fail                              | "gives hisaab_app no INSERT…", "does not let hisaab_app write directly…"                     |
| `hisaab_app` can't read `auth.*` or `internal.*`; `hisaab_auth` can't read domain data                         | "keeps hisaab_app out…", "keeps hisaab_auth out…"                                            |
| `hisaab_auth` can execute exactly one app function                                                             | "lets hisaab_auth call exactly one app function"                                             |
| Outsiders get "not found", members get "forbidden" for admin actions                                           | "treats outsiders as if the group doesn't exist", "reserves admin actions for admins"        |
| A group always keeps an admin, **even under concurrency**                                                      | "serialises two admins leaving at the same moment: exactly one succeeds"                     |
| Expired, revoked, used-up, forged and truncated invites all fail the same way                                  | the "abuse" block in `invites.test.ts`                                                       |
| Two simultaneous redemptions of a last use: exactly one wins                                                   | "lets exactly one of two simultaneous redemptions take the last use"                         |
| A ghost is claimed once, keeping its row (so history follows)                                                  | "attaches the signed-up user to the ghost's row, once"                                       |
| The app connects as `hisaab_app`/`hisaab_auth`, never as the owner, even when Vercel injects owner credentials | `src/env.test.ts`                                                                            |
| End to end: sign in, create, invite, join in a second browser, leave; the group is then "not found"            | `tests/e2e/groups.spec.ts`                                                                   |

## 4. Trade-offs and what was deliberately not done

- **Functions for writes instead of write policies.** Rules like "you may rename yourself but not promote yourself" or "the last admin can't leave" don't fit per-row policies. Definer functions express them plainly, but they bypass RLS. Mitigations:
  - explicit checks first;
  - `search_path` pinned, so a caller can't plant a look-alike function;
  - EXECUTE revoked from PUBLIC;
  - every function tested as an outsider, a member and an admin.
- **RLS enabled, not forced.** Forcing it would apply policies to the owner as well, which locks out the definer functions. Safety comes instead from the app never connecting as the owner (`src/env.ts` swaps credentials, and a test proves it).
- **Hash, not signature, for invite tokens.** Revocation and use counting need a database row anyway. A plain SHA-256 is enough for a 256-bit random token; slow hashes are for guessable secrets like passwords. A signed JWT would add a key to rotate and buy nothing.
- **The link is shown once.** Because only the hash is stored, a lost link can't be shown again. You make a new one and revoke the old. That's slightly less convenient, and much safer if the database or a backup leaks.
- **"Not found" for outsiders.** An outsider can't tell "no such group" from "not your group". Page responses stream, so the HTTP status is 200 while the content says "Nothing here". The content is what protects the information.
- **Rate limits.**
  - Sign-in limits are loose per IP, because mobile carriers put many phones behind one address, and strict per email.
  - Invite creation and redemption are limited per user, previews per IP.
  - Counters live in Postgres: one more write per request, but no new service to sign up for.
- **Not done yet:**
  - account deletion (M8): a deleted user's member rows become ghosts, but an admin must hand over the role first;
  - audit log;
  - email change;
  - passkeys (considered in M8).

## 5. Interview questions

**Q1. How does Postgres know which user is asking, given you use a connection pool?**
After validating the session, the server opens a transaction and runs `set_config('app.user_id', $1, true)`. The third argument makes it transaction-local, like `SET LOCAL`. Policies read it through `app.current_user_id()`. Because it vanishes at COMMIT, Neon's transaction-mode pooler can hand the connection to another request safely. A test runs two transactions on the same connection and checks that the second sees nothing.

**Q2. Why not just add `WHERE user_id = $1` in your queries?**
Because one forgotten `WHERE` leaks data, and code review is the only defence. With RLS the database enforces the rule for every query, including ones written later, ad-hoc debugging queries, and SQL injection. App code still filters for performance and clarity; RLS makes forgetting harmless.

**Q3. Postgres skips RLS for superusers and table owners. How did you make sure that doesn't happen?**
`hisaab_app` and `hisaab_auth` are created by SQL with NOBYPASSRLS and own nothing. On Neon, roles made in the console join `neon_superuser`, which has BYPASSRLS, so ours are deliberately created in a migration. The Vercel integration injects owner credentials, so `src/env.ts` rewrites the username and password to our roles. Tests check every inherited role for BYPASSRLS and superuser.

**Q4. Your policy on `group_members` needs to check membership in `group_members`. Doesn't that recurse?**
It would if the policy queried the table directly. The check lives in `app.is_member()`, a STABLE SECURITY DEFINER function. It runs as the owner, which bypasses RLS, and returns only a boolean. It is the standard pattern. The function is safe because it takes no table-valued input and reveals nothing but yes/no for the caller's own membership.

**Q5. What are the risks of SECURITY DEFINER functions, and how do you contain them?**
They run with the owner's rights, so a missing check is a privilege escalation, and an unpinned `search_path` lets a caller substitute their own `=` operator or function. Each function pins `search_path = pg_catalog, pg_temp`, checks identity and authorization first, and is executable only by `hisaab_app`. There are few of them, they're small, and each is tested as every kind of caller.

**Q6. Two admins click "leave" at the same moment in a group with a third, plain member. What happens?**
Without care, both would see the other still as admin and both would leave, leaving no admin. The trigger first locks the group row (`SELECT … FOR UPDATE`). The second transaction waits for the first to commit. Under READ COMMITTED, its next statement gets a fresh snapshot, sees the first admin gone, and raises HA409. The integration test reproduces this with two connections and an open transaction.

**Q7. How do you stop an invite with one use left being redeemed twice?**
`redeem_invite` reads the invite with `FOR UPDATE`. The second redeemer blocks on the row lock until the first commits, then re-reads the row, sees `use_count = max_uses`, and fails. A CHECK constraint (`use_count <= max_uses`) is a second net. The test holds the first transaction open, starts the second, and asserts exactly one join.

**Q8. Why store a hash of the invite token? Why SHA-256 and not bcrypt?**
If the database or a backup leaks, hashes can't be turned back into working links. bcrypt or Argon2 exist to slow down guessing of low-entropy secrets like passwords. A 256-bit random token can't be guessed, so a fast hash is correct, and it keeps the lookup a simple unique-index equality.

**Q9. What does an attacker learn from probing invite tokens?**
Nothing useful. Malformed tokens are rejected before the database. Valid-shape tokens that are wrong, expired, revoked or used up all return the same "invalid" preview and the same HA404 on redeem. Previews are rate-limited per IP, redemptions per user and per IP, and the token space is 2^256.

**Q10. What would change to support deleting an account (M8)?**
The foreign key from `group_members.user_id` to `auth.user` is `ON DELETE SET NULL`, so a deleted user's spots become ghosts and the ledger stays balanced. The check "ghosts are never admins" means an admin must hand over the role first. The deletion flow will do that explicitly (promote the longest-standing member, or ask), and then delete from both schemas in one operation.
