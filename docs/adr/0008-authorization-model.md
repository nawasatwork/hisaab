# ADR 0008: Authorization model: RLS reads, checked functions for writes, ghost members, hashed invites

- Status: Accepted (approved by tech lead with the M2 plan, 2026-12-23)
- Date: 2026-12-23

## Context

- The brief: **row-level security on every table**. The app connects as a non-owner role, and the user id is set per transaction.
- Groups have roles (admin, member). A group must never be left without an admin while people remain in it.
- **Ghost members** (decided at M2 start): a member can be added by name before they sign up, and can later claim that spot, with its history, through an invite.
- Invites: a link that expires, can be revoked and has a use limit. Abuse cases must be proven by tests.

## Decision

### Identity per transaction

The server resolves the session through Better Auth, then runs every database call inside `withUser(userId, tx => …)`. This opens a transaction and runs `select set_config('app.user_id', $1, true)`. The `true` makes the setting **transaction-local**, so it is safe behind Neon's transaction-mode pooler: the next transaction on the same server connection doesn't inherit it. Policies read it through `app.current_user_id()`. Outside `withUser`, the id is null and every policy denies.

### Reads: RLS policies

Every table in `public` has RLS **enabled**, and policies grant `SELECT` only to active members of the row's group. RLS is not _forced_: the table owner (used only by migrations and by the definer functions below) still bypasses it. That is deliberate; forcing it would lock the functions out. The app never connects as the owner (`src/env.ts` swaps the credentials). A member counts as active when `left_at` is null and `user_id` is the current user. The membership check is a `SECURITY DEFINER` function, `app.is_member(group_id)`. If the policy on `group_members` queried `group_members` directly, it would recurse into its own policy.

### Writes: narrow, checked functions

Membership rules aren't per-row ("only admins may change roles; you may rename yourself but not promote yourself; the last admin can't leave"), and policies express them badly. So `hisaab_app` gets **no** INSERT, UPDATE or DELETE on M2's tables. Writes go through small `SECURITY DEFINER` functions: `create_group`, `rename_group`, `add_ghost_member`, `rename_member`, `set_member_role`, `remove_member`, `leave_group`, `create_invite`, `revoke_invite`, `invite_preview` and `redeem_invite`. Each one:

- checks authorization explicitly, first thing, using the same `app.current_user_id()`;
- pins `search_path` (definer functions are otherwise hijackable);
- is executable only by `hisaab_app` (revoked from PUBLIC).

Integration tests call every function as the real app role, as an outsider, a member and an admin.

A **database trigger** enforces "at least one active admin while any signed-up member remains". The rule therefore holds even if a future function forgets it.

### Ghost members

`group_members.user_id` is nullable. A ghost has `user_id = null`, a display name and role `member`, and a check constraint enforces that. M3's splits reference **members**, not users, so a ghost can owe money before signing up. A **targeted invite** (`target_member_id`, single use) lets a person claim the spot: redeeming sets `user_id` on the ghost row, and its history comes with it. If a signed-up user is deleted, the foreign key sets `user_id` to null, and they become a ghost again.

### Invites

- The link carries a 256-bit random token (base64url). The database stores **only its SHA-256 hash**, so a leaked database or backup gives up no working links. A plain hash is enough because the token is high-entropy; a slow hash only matters for guessable secrets like passwords.
- **Not a signed JWT:** revocation and use counting need a database row anyway, and a signature would add a second secret to rotate.
- `redeem_invite(hash)` locks the invite row (`FOR UPDATE`). It then checks revoked, expired and uses-left, adds or reactivates the member (or claims the ghost), and counts the use, all in one transaction. Two people racing for a last use can't both get in. Re-redeeming by someone who is already a member succeeds without using up a use.
- Failures return one generic "invalid or expired" result to the caller, so there are no distinguishing error messages for an attacker probing tokens.

### Rate limits for app endpoints

The function `app.hit_rate_limit(key, window_seconds, max)` keeps fixed-window counters in a table neither role can read directly. It covers invite creation, preview and redemption. Sign-in endpoints use Better Auth's own database limiter (ADR 0007).

## Consequences

- Authorization lives in two places, policies and functions. The invariant tests and `docs/explain/rls.md` document both.
- **Definer functions are the risky part:** each bypasses RLS by design. Mitigations: few functions, explicit checks, pinned `search_path`, and tests for every function as every kind of caller.
- **Leaving is soft** (`left_at`). M3 ledger rows keep pointing at the member, so balances stay explainable after someone leaves.
- A test fails if any table in `public` lacks RLS, so a new table can't ship unprotected.
