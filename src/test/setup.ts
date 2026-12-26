import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Vitest runs without globals, so Testing Library can't register its own
// cleanup. Unmount after each test so component tests don't leak DOM.
afterEach(() => cleanup());

// jsdom has no IntersectionObserver (every supported browser does). Report
// everything as on screen, so rows that wait to be near it act at once.
if (typeof window !== "undefined" && !("IntersectionObserver" in window)) {
  class OnScreen {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback(
        [{ isIntersecting: true, target } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  (window as { IntersectionObserver: unknown }).IntersectionObserver = OnScreen;
}
