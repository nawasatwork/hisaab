# Installing, opening offline, and speed on a slow phone

Milestone M7. Decision record: [ADR 0013](../adr/0013-pwa-and-performance.md). Builds on [sync.md](sync.md) (M6's device copy).

Code:

- `src/pwa/rules.ts`: what's saved, for how long, and when it's forgotten. Pure, shared by the worker, the page and the tests.
- `src/pwa/worker.ts`: the service worker's logic, written against injected `caches`, `fetch` and clock, so tests drive it without a browser.
- `src/pwa/sw.ts`: wires the logic to the worker's real events. `scripts/build-sw.ts` compiles it to `public/sw.js` at build time.
- `src/pwa/client.ts`, `src/pwa/app-updates.tsx`: registering, reporting visits, the "New version available" bar.
- `src/pwa/install.ts`, `src/app/groups/install-app-button.tsx`: "Install app".
- `src/app/manifest.ts`, `src/app/pwa-icon/`, `src/app/apple-icon.tsx`: the web manifest and icons, drawn at build time.
- `lighthouserc.cjs`, `scripts/perf/`, `tests/perf/`: the measurements.

## 1. In plain words

Ayesha adds Hisaab to her home screen. Next week she's on a bus with no signal and taps the icon.

- **A service worker sits between the app and the network.** It's a small script the browser keeps running for the site, even when there's no page open. Every page load goes through it, so it can answer from a saved copy when the network can't.
- **It saves the screens she has opened.** When she opens a group, the page tells the worker "I'm /groups/abc, and I use these files". The worker saves the page and the files. No signal next week? The worker shows the saved page. M6's device copy then takes over and shows everything up to date as of her last sync, including anything she adds now.
- **A screen she has never opened** shows "This screen needs a connection", with a link back to her groups. That's the choice the tech lead made: no downloading everything in advance on a metered line.
- **Saved screens hold her data, so they're forgotten** when she signs out, when someone else signs in on the same phone, or when the server says she's no longer allowed (a redirect, 401, 403 or 404). A server error doesn't count: it says nothing about her.
- **New version:** when we deploy, her phone downloads the new worker in the background, and it waits. She sees "New version available" with a Refresh button. Nothing changes under her thumb while she's typing.
- **Fast on a cheap phone:** we measured the group screen on a 3G connection with the CPU slowed 6× and found where the time went. Four fixes halved the work (below).

## 2. Whiteboard version

```
 tap icon / navigate to /groups/abc
        │
        ▼
 service worker: is it a saved screen? ── no ──► network, or offline page if that fails
        │ yes
        ▼
 race:  network ─── answers within 6 s ──► show it, save a dated copy
          │
          ├── fails (no signal) ─────────────► show saved copy (or offline page)
          └── silent for 6 s ────────────────► show saved copy, keep saving in background

 page loaded ── 3 s later ──► postMessage {visited, path, files}
                               worker: copy younger than 10 min? skip : fetch & save page + files

 response says signed out (redirect)  ──► forget every saved screen
 response says 401 / 403 / 404        ──► forget this screen
 sign-out / another user signs in     ──► forget every saved screen + device copy

 deploy ─► browser fetches /sw.js (never cached) ─► new worker installs, WAITS
          page sees "installed while another is in charge" ─► "New version available"
          Refresh ─► {activate-update} ─► skipWaiting ─► controllerchange ─► reload
```

Three caches, named by format and not by release, so a deploy never empties them:

| Cache  | Holds                               | Strategy                                     |
| ------ | ----------------------------------- | -------------------------------------------- |
| shell  | the offline page and its files      | saved at install; install fails without them |
| static | `/_next/static/*` (content-hashed)  | cache first; 400 files, oldest go            |
| pages  | saved screens, with a saved-at time | network first, copy on failure or after 6 s  |

## 3. Invariants and the tests that prove them

| Invariant                                                                                       | Proved by                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A saved screen opens with no connection                                                         | `worker.test.ts` "offline: shows the saved copy"; e2e `pwa.spec.ts` "opens with no signal: saved screens work, others say they need a connection"                                         |
| A silent connection doesn't hang the app                                                        | `worker.test.ts` "a connection that doesn't answer: the saved copy after the timeout"                                                                                                     |
| With nothing saved, a slow network is waited for, not abandoned                                 | `worker.test.ts` "a slow connection with nothing saved: keeps waiting for the network"                                                                                                    |
| Only the chosen screens are ever stored                                                         | `rules.test.ts` "doesn't save screens that need the server"; `worker.test.ts` "screens that aren't saved … are never stored"                                                              |
| Redirects, errors and non-pages are never saved                                                 | `rules.test.ts` "doesn't keep redirects, errors, non-pages or followed redirects"                                                                                                         |
| Signed out: every saved screen goes; removed from a group: that screen goes; server error: kept | `worker.test.ts` "forgetting saved screens" (3 tests); `rules.test.ts` "forgets the copy when signed out or no longer allowed, not on a server error"                                     |
| Sign-out and a different user wipe saved screens with the device copy                           | `engine.test.ts` "forgets the saved offline screens along with the copy"                                                                                                                  |
| Only this site's build files are saved, and the static cache is bounded                         | `rules.test.ts` "are this site's /_next/static files only"; `worker.test.ts` "keep at most 400, dropping the oldest"                                                                      |
| API and sync requests never go through the cache                                                | `worker.test.ts` "API, sync, other sites, and anything but GET"                                                                                                                           |
| A new release waits until the person taps Refresh, and the bar shows once                       | `client.test.ts` "watchForUpdate" (6 tests); `worker.test.ts` "Refresh tells the waiting release to take over"; e2e "a new release shows 'New version available'; Refresh switches to it" |
| An update keeps saved data, drops only older cache formats                                      | `worker.test.ts` "activating drops caches of an older format, keeps others' caches …"                                                                                                     |
| Offline add, reload, back online: it reaches everyone                                           | e2e `pwa.spec.ts` "offline: add, reload, come back online, and it reaches everyone"                                                                                                       |
| Installable: manifest, icons, `sw.js` never cached                                              | e2e `pwa.spec.ts` "is installable: manifest, icons and the links phones look for"                                                                                                         |
| The hand-written sync parsers accept and reject exactly what zod does                           | `protocol.test.ts` property tests: valid pages, one thing broken (2,000 cases), anything at all                                                                                           |
| Pages stay inside budget on 3G with a slow CPU                                                  | Lighthouse CI (`lighthouserc.cjs`), 4 pages, median of 3 runs                                                                                                                             |

## 4. Performance: what was measured, and what changed

Measured locally on the production build, Lighthouse 0.18 with **real** throttling: regular 3G (300 ms round trip, 700 kbps) and the CPU slowed 6×. Median of 3 runs.

| Page                                | Score | LCP   | Blocking time | Before the fixes (LCP / blocking) |
| ----------------------------------- | ----- | ----- | ------------- | --------------------------------- |
| Home                                | 0.87  | 3.0 s | 195 ms        | 3.1 s / 415 ms                    |
| Design                              | 0.77  | 3.5 s | 316 ms        | not measured                      |
| Your groups                         | 0.84  | 3.2 s | 213 ms        | 3.4 s / 568 ms                    |
| Busy group (6 people, 150 expenses) | 0.68  | 3.6 s | 515 ms        | 4.0 s / 1,308 ms                  |

How the work was found: CPU profiles of the busy group at 6×. The four biggest costs, and the fixes:

1. **zod in the browser.** It checked sync responses. It was replaced with two small hand-written parsers, which property tests hold to the zod schemas.
2. **Swipe-to-act set up on every row.** Dragging now turns on only for rows near the screen (an IntersectionObserver).
3. **Re-rendering every row when one changes.** Rows are memoized and take plain values.
4. **Up to 200 rows on first render, each amount split into one element per digit.** The list now shows the latest 50 with "Show earlier", and an amount that isn't animating is one text node. The page went from 5,511 elements to 1,902.

All the browser's script together went from 1,146 KB to 1,038 KB uncompressed after these changes, and zod is in no browser file now.

Same machine, both builds interleaved, 6× CPU, medians of 4: main-thread busy time 1,952 → 1,085 ms (−44%), blocking time 716 → 316 ms (−56%).

## 5. Trade-offs, and what was deliberately not done

- **Hand-written worker, not Serwist/Workbox.** Their Next plugins hook into webpack, and this project uses Turbopack. Writing it also means owning every caching rule. The cost: about 230 lines, and tests for edge cases a library would already cover.
- **Network first for screens, not cache first.** A cache-first screen opens instantly but shows old balances until something refreshes. Network first shows the truth when there's signal. The 6 s timeout covers the bad middle case, a signal that's there but silent.
- **Saved screens, not a client-rendered shell.** A shell that draws everything from IndexedDB would open any group offline, but it means rewriting every server-rendered screen. The saved page plus M6's device copy gets the same result for screens you use.
- **`experimental.useOffline` stays off.** Without it, a failed in-app navigation becomes a full page load, which the worker can answer. Less framework magic, one code path.
- **No `skipWaiting()` on install.** The new version waits for Refresh, so an open form never reloads by surprise. The cost: someone who never taps Refresh stays on the old version until all tabs close.
- **Real throttling in Lighthouse, not simulation.** Simulation guessed 7.9 s LCP for the group screen, where real throttling measured 4.0 s. Real throttling is noisier, so budgets are on medians with headroom.
- **No budget on the overall score.** On 3G it mostly reflects the network. The budgets are on what people feel: LCP, blocking time, layout shift, script size, accessibility.
- **Not done:** background sync (Safari doesn't support it, and M6's engine already resends when the app is open); push notifications (M9 at the earliest); pre-saving every group.

## 6. Interview questions

**Q1. Why does the app open offline at all, when every screen is rendered by the server?**
The service worker answers the page load. When a screen is opened online, the worker saves the HTML and the build files it references. Offline, the browser asks the worker for `/groups/abc`, and it returns the saved HTML. The scripts load from the static cache, React hydrates, and M6's sync engine replaces the saved data with the device copy from IndexedDB.

**Q2. Why network first with a 6 s timeout, and why 6?**
Network first, because a saved screen of money figures can be wrong, and with signal we'd rather show the truth. A pure network-first strategy hangs on a connection that's there but not answering, which is common on Pakistani 3G. The timeout fixes that. Six seconds because the first request after the free database sleeps measured about 2 s from Pakistan, and 3G adds more. With no connection at all, the request fails at once and the copy shows immediately; the timeout only matters for the silent case.

**Q3. Saved pages contain someone's balances. How do you stop the next person on the same phone seeing them?**
Four triggers forget them. Signing out wipes every saved screen with the device copy. A different user signing in does too: the sync engine notices the owner changed and calls `onWipe`. A redirect from the server (an expired session) forgets every screen. A 401, 403 or 404 forgets that one screen (removed from the group). A 500 keeps the copy, because it says nothing about the person.

**Q4. How does the update flow work, step by step?**
`sw.js` is served `no-store` and registered with `updateViaCache: "none"`, and each build stamps the commit id into it, so its bytes change with every release. The page calls `registration.update()` when it becomes visible and every 30 minutes. The browser installs the new worker, which waits because install doesn't call `skipWaiting()`. The page sees "installed, and another worker is in charge" and shows the bar. Refresh posts `activate-update`; the worker calls `skipWaiting()`; the page hears `controllerchange` and reloads once.

**Q5. Why does the cache name have a version, if releases don't change it?**
The number is the format of what's stored, not the release. A release changes file names (content-hashed), not the meaning of a cached entry. Emptying caches on every deploy would make every update look like a first visit, and on 3G that's minutes. If the stored format ever changes, the number goes up and `activate` deletes the old caches, leaving any other app's caches alone.

**Q6. Content-hashed files never change, so why limit the static cache?**
Because they pile up: every release adds new names, and old ones are never asked for again. 400 files is several releases' worth. Past that, the oldest go first. A page saved long ago might need a dropped file, but then it's old enough that its HTML would be refetched online anyway.

**Q7. You removed zod from the client. How do you know the hand-written parser is as strict?**
Property tests with fast-check compare the two on three kinds of input. Valid pages: both accept, with identical output. Valid pages with one random thing broken (a field set to a random value, deleted, or added; 2,000 cases): both accept or both reject. Anything at all: same. The test found a real gap: `.map` skips holes in sparse arrays, so `[ , {...}]` passed. Now the parsers use an index loop. The zod schemas stay on the server as the source of truth.

**Q8. Lighthouse's default said the group page had a 7.9 s LCP. Why didn't you trust it?**
Its default "simulate" mode loads the page fast and then estimates what 3G would do from one model of the page load. The group screen streams: a static shell first, then the data (partial prerendering). The model misjudged that. Running with real network and CPU throttling measured 4.0 s. Simulation is fine for a static page; for a streamed one, measure.

**Q9. How did you find what to fix, rather than guessing?**
CPU profiles of the busy group at 6× slowdown, attributed to source with source maps. The biggest costs were zod's start-up, drag set-up on every row, re-rendering all rows, and thousands of per-digit elements. Each fix was checked by an interleaved A/B on the same machine (base build and new build alternating, medians of 4), because single runs varied too much to trust.

**Q10. What would you do if a group had 5,000 expenses?**
The list already shows 50 with "Show earlier", and balances come from totals, not the rendered rows. Next would be measuring the device copy: M6 stores each group's snapshot as one IndexedDB record, rewritten after each pull. If that got slow, split it per record. Beyond that, virtualize the list. None of that is needed at the sizes measured, so it isn't built.
