# ADR 0013: Installable app, opening offline, and speed on a slow phone

- Status: Accepted (options chosen by the tech lead at the start of M7)
- Date: 2026-12-27
- Builds on: [0002 Hosting](0002-hosting-and-realtime.md), [0006 Design direction](0006-design-direction.md), [0012 Offline sync](0012-offline-sync.md)
- Explain-back: [pwa.md](../explain/pwa.md)

## Context

M7: Hisaab installs to the home screen, opens with no signal, tells people when a new version is out, and is measured on the phones and networks it's for: 3G and a cheap Android phone. M6 made the group screen work offline while the app is open, but opening the app with no signal still failed, because every screen is rendered by the server.

## Decisions (made by the tech lead)

1. **A hand-written service worker, not a library.** About 230 lines in `src/pwa/worker.ts`, plus the shared rules in `src/pwa/rules.ts`,, compiled by esbuild into `public/sw.js` at build time.
   - The rejected options: Serwist (the maintained successor to next-pwa) and Workbox. Both are free and solid, but their Next.js plugins hook into webpack, and this project builds with Turbopack. A library also hides the parts an interviewer will ask about: which responses are cached, when a saved copy is forgotten, how an update takes over.
   - What we give up: the edge cases these libraries already handle. They're covered by 33 unit tests against a fake cache, plus 4 e2e tests in a real browser.
2. **What opens offline: screens you've already opened.** The home page, your groups, and each group you've visited are saved as you use them. Other screens (settings, invites, expense details) show "This screen needs a connection".
   - The rejected options: saving every group in advance (more data on the phone, and more downloads on a metered line), or a client-rendered shell that draws everything from IndexedDB (a rewrite of every screen, for M7).
   - The group screen works offline because M6's device copy takes over once the saved page has loaded.
3. **Updates: a "New version available" bar with a Refresh button.** A new release installs in the background and waits. Refresh tells it to take over, then the page reloads.
   - The rejected options: switching silently on the next launch (people wouldn't know why things changed), or switching straight away (an open form could reload under someone's thumb).

## Design

- **Three caches** (`src/pwa/rules.ts`). The number in each name is the cache's format, not the release, so an update never empties them.
  - _shell_: the offline page and its files, saved at install. Install fails if they can't be fetched, so the browser tries again later.
  - _static_: `/_next/static` files. Their names include a hash of their content, so a saved copy is never wrong, only unused. Served cache-first. Kept to 400 files; the oldest go first.
  - _pages_: saved screens, as HTML, with a header saying when each was saved.
- **Opening a saved screen:** try the network first and save what comes back. If the network fails, show the saved copy. If it hasn't answered after 6 s, also show the saved copy: a connection that's there but silent shouldn't look like a hang. The first request after the free database sleeps took about 2 s from Pakistan (measured below), so 6 s leaves room for a cold start.
- **Saving the files a screen needs:** the page posts its own path and the build files it uses to the worker. The worker saves both, unless it has a copy younger than 10 minutes. The page waits 3 s after opening before it posts, so the save doesn't compete with the first render on a slow phone.
- **Forgetting saved screens, because they hold your data:**
  - A redirect (signed out) forgets every saved screen.
  - 401, 403 or 404 forgets only that screen (removed from the group, or the group was deleted).
  - A server error keeps the copy; it says nothing about you.
  - Signing out, or another user signing in on the same browser, wipes every saved screen together with M6's device copy (`onWipe` in the sync engine).
- **Next.js's offline mode stays off.** With `experimental.useOffline` off, a failed in-app navigation falls back to a full page load (in `fetch-server-response.js` in this Next version). The service worker answers that page load from its saved copy, so the router needs no changes.
- **The update flow:** `sw.js` is served with `Cache-Control: no-store` and registered with `updateViaCache: "none"`, so the browser always sees a new release. Each build stamps the release (the commit id) into the file. The page checks for an update when it becomes visible and every 30 minutes. Install doesn't call `skipWaiting()`; Refresh does.
- **Installing:** the web manifest, icons drawn at build time (any and maskable), an Apple touch icon, and an "Install app" item in the account menu. Android uses the browser's install prompt; iPhone shows "Add to Home Screen" steps. The item hides once the app is installed.

### Performance

4. **Measured on real throttling, not Lighthouse's estimate.** Lighthouse's default "simulate" mode guessed the busy group's LCP at 7.9 s. With real throttling it measured 4.0 s. Simulation models one page load, and the group screen streams its content in after the shell (partial prerendering). CI now uses `throttlingMethod: "devtools"` with Lighthouse's regular 3G preset (300 ms round trip, 700 kbps) and the CPU slowed 6×.
5. **Budgets on what people feel, measured on four pages,** two of them signed in. A seed script signs in with a real browser and makes a busy group: 6 people and 150 expenses. Budgets are the median of 3 runs: LCP ≤ 4 s, blocking time ≤ 500 ms (set from the CI runner's numbers, which are faster than the development laptop's), layout shift ≤ 0.05, script ≤ 300 KB over the wire, accessibility ≥ 0.95. The overall performance score isn't a budget: it's a weighted mix of these, and on 3G it mostly reflects the network.
6. **What made the busy group screen faster** (each was found in a CPU profile at 6×):
   - **zod is no longer sent to the browser.** The device checked every sync response with zod. Two hand-written parsers do the same job (`parsePullPage`, `parsePushResponse` in `src/sync/protocol.ts`). The zod schemas stay on the server (`src/sync/schemas.ts`), and property tests prove the parsers accept and reject exactly what zod does: on valid pages, on pages with one random thing broken (2,000 cases each), and on arbitrary values. The test found a gap (holes in sparse arrays), which was fixed.
   - **The activity list shows the latest 50,** with "Show earlier (N more)". The server's first render sends 50, where it sent 200.
   - **Rows are memoized,** with plain values as props, so a new expense doesn't re-render the other rows.
   - **Swipe-to-act turns on only for rows near the screen.** Setting up dragging on 50 rows was a large part of the startup work.
   - **An amount that isn't animating renders as one text node,** not one element per digit.

## Consequences

- **The first visit to a screen must be online.** A group you've never opened can't open offline. That's what the tech lead chose; the offline page says so plainly.
- **A saved screen can be out of date** until the device copy loads. For a group, M6's sync fixes that within a moment. The "your groups" list shows what it showed last time.
- **An expired session on the same user's phone** keeps the saved screens until someone signs in. The next online visit gets a redirect, which forgets them. The data is the same user's own.
- **The hand-written parsers must change with the protocol.** The property tests fail if they drift from the zod schemas, which stay the single source of truth.
- **Long histories need a tap.** Activity older than the latest 50 is behind "Show earlier". Balances still count everything.
- **Free tier:** nothing new to host. The service worker is a static file, and saving screens re-fetches a page at most once every 10 minutes per screen. Lighthouse runs in GitHub Actions (free for public repositories).
