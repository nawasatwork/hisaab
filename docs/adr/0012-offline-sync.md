# ADR 0012: Offline sync: device copy, outbox, first edit wins

- Status: Accepted (chosen by tech lead, 2026-12-24)
- Date: 2026-12-24
- Builds on: [0005 Sync model](0005-sync-model.md), [0009 Ledger](0009-ledger-and-splits.md), [0010 Settle up](0010-settle-up.md), [0011 Live updates](0011-live-updates.md)
- Explain-back: [sync.md](../explain/sync.md)

## Context

M6: losing the signal must not stop anyone. Expenses and payments can be added, edited and deleted without a connection, they're sent when it returns, and nothing is lost or applied twice. ADR 0005 fixed the outline: client-generated ids, a durable outbox, gapless per-group seqs, pull by cursor. Two things were left for M6: what happens when two people change the same expense, and how far offline goes.

## Decisions (made by the tech lead)

1. **Conflict rule: first edit wins.** When an edit reaches the server after someone else changed the same expense, it isn't applied. Its author sees a card: "Your edit to “Lunch” wasn't saved". They can make the change again on top of the current version, or keep the other version. A delete gets "Delete anyway" or "Keep it". A payment recorded from a suggestion that went out of date while offline gets "Record anyway" or "Don't record".
   - No money figure is ever overwritten silently. The database already refused stale edits (`p_expected_version`, M3), so the rule needed no new server logic.
   - The rejected option was "later edit wins": simpler for the late editor, but someone's correction could disappear without them doing anything. ADR 0005's early lean was this one; the tech lead chose against it.
2. **Scope: the connection dropping while the app is open.** Opening the app with no signal (an offline app shell) comes in M7 with installing, because the two depend on each other. Group settings, members, invites and sign-in still need a connection.

## Design

- **Server** (`/api/groups/:id/sync`, `src/server/sync-store.ts`):
  - **Pull** (`GET ?after=N`): up to 500 events after seq N, plus the latest version of every record they touched and the member list. A record can be newer than the page; that's safe because a device only moves a record forward.
  - **Push** (`POST`): up to 50 queued changes, applied in order, each in its own transaction, through the same checked database functions as before. Each gets "ok" or a refusal (conflict, stale, invalid, forbidden, not found). The hourly write limit stops the batch early with `stopped: "rate_limited"`, and the rest is sent later. One live nudge goes out per batch.
  - **Protocol version** in a custom header (`X-Hisaab-Sync: 1`). An old client gets 426 and a "reload" banner. The custom header also means another site can't make the browser send these requests with the user's cookie: it would need a CORS preflight that's never granted.
  - These became the only ledger write path. The M3/M4 server actions were removed.
- **Device** (`src/sync/`):
  - **Copy**: per group, the confirmed records and the cursor (one IndexedDB record per group), and the outbox (IndexedDB numbers items, so two tabs adding at once still get an order).
  - **Screen** = confirmed records with the outbox replayed on top (`state.ts`). A queued change whose version the confirmed copy already has is skipped: either it's confirmed, or someone got there first and the server will refuse it. Refused changes never count towards balances.
  - **Engine** (`engine.ts`): a run is push, then pull. Runs for a group never overlap; requests during a run share one follow-up. Accepted changes stay in the outbox as "done" until the next pull brings the confirmed record, then both swap in one update, so a row never blinks out. Network failures back off (1 s to 30 s, with jitter); coming back online sends at once.
  - **Forms** wait up to 8 s for the server. Past that, or offline, they close with "Saved on this phone". A refusal while the form is open shows in the form, as before.
  - **Live nudges** pull just the new changes, replacing M5's `router.refresh()` for the ledger. Member nudges still refresh the page and pull. The 200-expense limit of the first render goes away once the device copy loads.
  - **Privacy**: the copy belongs to one user. Another user signing in on the same browser wipes it first; signing out wipes it, with a warning if changes haven't been sent.
- **Two server changes, both found while building M6:**
  - **Migration 0010** (found by the simulator): a resent edit was recognised as a retry only while it was still the latest version. If the reply was lost and someone edited on top, the resend was called a conflict, and the phone showed an applied edit as refused. Now "version expected+1 exists, by me, with this content" counts as done, whatever followed.
  - **Migration 0011**: a payment from a suggestion now also names the device's queued changes (`expectedChanges`). Before, adding an expense offline and then recording a suggestion that counted it made the payment stale because of your own expense. Now only changes by anyone else make it stale. A suggestion recorded for different people than suggested is just a payment, with no check.
- **The simulator** (`src/sync/simulator.test.ts`): three phones on a network that loses requests and replies and goes offline, making every kind of change. A fake server follows the database's rules, and `tests/integration/sync.test.ts` holds the real server to the same expectations. After the network heals, every run checks:
  - every phone matches the server;
  - no change was applied twice;
  - nothing was lost (every change was applied, or is shown as refused);
  - nothing shown as refused was applied;
  - balances agree and sum to zero.

  It runs 300 schedules in CI, and `SIM_RUNS=5000` passed locally in about 9 s. It found the engine bug fixed in the first commit and the retry gap fixed by 0010.

## Consequences

- **First edit wins needs the late editor to act.** That's deliberate: money doesn't change without a person deciding.
- **Offline, the detail and history pages can't open** (they're server pages). Tapping a row offline opens the editor on the device's copy instead. History catches up when online. M7's app shell may change this.
- **The group snapshot is one IndexedDB record,** rewritten after each pull. Simple and atomic. Groups would need thousands of expenses before that's slow; not measured yet (M7).
- **Device and server compute balances separately** (`memberTotals` vs `app.group_balances`). An integration property test checks they agree over random histories.
- **The stale check names exact changes, not people.** A change you made on another device isn't in this device's list, so it still makes a suggestion stale. Recording the same suggestion on your phone and your laptop gives one payment and one refusal, as for two people.
- **Free tier:** one pull per nudge per open screen, plus pushes. A pull reads only what changed, where M5's refresh re-read the whole screen. Pulls are rate limited at 1,200 per user per hour. The real cost on Neon and Vercel isn't measured yet (M7).
