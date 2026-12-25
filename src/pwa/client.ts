import { CACHE, type ToWorker } from "./rules";

/**
 * The page's side of the service worker (ADR 0013): register it, notice a
 * new release, tell it which screen is showing, and forget saved screens on
 * sign-out. Browser-only; every function is a no-op where service workers
 * don't exist (old browsers, some private modes, plain http).
 */

const supported = () => typeof navigator !== "undefined" && "serviceWorker" in navigator;

/** How often an open app asks whether there's a new release, besides each time it comes back to the front. */
export const UPDATE_CHECK_MS = 30 * 60 * 1000;

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  try {
    // updateViaCache "none": the browser's HTTP cache never hides a new release.
    return await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  } catch {
    return null; // e.g. blocked by browser settings: the app still works online.
  }
}

/**
 * Calls `onUpdate` once a new release is installed and waiting. A first
 * install isn't an update: with no worker in charge yet, nothing waits.
 * Returns a function that stops watching.
 */
export function watchForUpdate(
  registration: ServiceWorkerRegistration,
  container: Pick<ServiceWorkerContainer, "controller">,
  onUpdate: () => void,
): () => void {
  let told = false;
  const tell = () => {
    if (told || !container.controller) return;
    told = true;
    onUpdate();
  };

  if (registration.waiting) tell();

  const track = (worker: ServiceWorker | null) => {
    if (!worker) return;
    const onState = () => {
      if (worker.state === "installed") tell();
    };
    worker.addEventListener("statechange", onState);
    onState();
  };
  const onFound = () => track(registration.installing);
  registration.addEventListener("updatefound", onFound);
  track(registration.installing);

  return () => registration.removeEventListener("updatefound", onFound);
}

/**
 * "Refresh" on "New version available": the waiting release takes over, and
 * the page reloads once it has. Unsent changes are in IndexedDB, so they're
 * safe across the reload.
 */
export function applyUpdate(registration: ServiceWorkerRegistration): void {
  const waiting = registration.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), {
    once: true,
  });
  waiting.postMessage({ type: "activate-update" } satisfies ToWorker);
}

/**
 * Tell the worker this screen is showing, with the build files the page has
 * loaded so far (including ones fetched after load, like the animation
 * engine), so the screen opens offline next time.
 */
export async function reportVisit(path: string): Promise<void> {
  if (!supported()) return;
  const registration = await navigator.serviceWorker.ready;
  const files = performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith("/_next/static/"))
    .map((url) => url.pathname + url.search);
  registration.active?.postMessage({ type: "visited", path, files } satisfies ToWorker);
}

/** Sign-out, or another person on this phone: saved screens hold the last person's data. */
export async function forgetSavedScreens(): Promise<void> {
  if (typeof caches === "undefined") return;
  await caches.delete(CACHE.pages);
}
