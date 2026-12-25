/**
 * Hisaab's service worker (ADR 0013). Compiled by scripts/build-sw.ts to
 * public/sw.js, with the release in a banner comment: a new release changes
 * the file's bytes, which is how the browser learns there's an update.
 *
 * The behaviour lives in ./worker.ts, where it's tested.
 */

import { createWorker } from "./worker";
import type { ToWorker } from "./rules";

declare const self: ServiceWorkerGlobalScope;

const worker = createWorker({
  caches: self.caches,
  fetch: (input, init) => fetch(input, init),
  origin: self.location.origin,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  skipWaiting: () => self.skipWaiting(),
  claim: () => self.clients.claim(),
});

// No skipWaiting here: a new release waits until the person chooses Refresh
// (or every tab closes), so a page never runs against files it didn't load.
self.addEventListener("install", (event) => event.waitUntil(worker.install()));
self.addEventListener("activate", (event) => event.waitUntil(worker.activate()));

self.addEventListener("fetch", (event) => {
  const response = worker.handleFetch(event.request, event.request.mode, (work) =>
    event.waitUntil(work),
  );
  if (response) event.respondWith(response);
});

self.addEventListener("message", (event) => {
  // Only pages of this site can message their own worker.
  event.waitUntil(worker.handleMessage(event.data as ToWorker));
});
