"use client";

import { useReducedMotion } from "motion/react";
import { useSyncExternalStore } from "react";

/**
 * Reduced motion = the OS setting OR a forced override (the /design page
 * toggle, so reviewers can see the calm variants without changing OS
 * settings). The override is mirrored to <html data-motion="reduced"> so the
 * CSS `reduced:` variant agrees with JavaScript-driven motion.
 */

let forced = false;
const listeners = new Set<() => void>();

export function setForceReducedMotion(value: boolean): void {
  forced = value;
  if (value) document.documentElement.setAttribute("data-motion", "reduced");
  else document.documentElement.removeAttribute("data-motion");
  listeners.forEach((notify) => notify());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useForcedReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => forced,
    () => false,
  );
}

/** True when motion should be calm: fades instead of travel. */
export function usePrefersCalmMotion(): boolean {
  const system = useReducedMotion() ?? false;
  return useForcedReducedMotion() || system;
}
