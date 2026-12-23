"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY } from "./theme-script";

/**
 * Theme preference store. The preference lives in localStorage. The resolved
 * theme lives on <html data-theme>, which is what CSS reads.
 * useSyncExternalStore keeps React in step with both, including OS-level
 * changes while the preference is "system".
 */

export type ThemePreference = "system" | "light" | "dark";

const listeners = new Set<() => void>();
const darkQuery = () => window.matchMedia("(prefers-color-scheme: dark)");

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

function applyTheme(preference: ThemePreference): void {
  const resolved = preference === "system" ? (darkQuery().matches ? "dark" : "light") : preference;
  document.documentElement.setAttribute("data-theme", resolved);
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    if (preference === "system") localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage blocked (private mode): the choice still applies for this page.
  }
  applyTheme(preference);
  listeners.forEach((notify) => notify());
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const query = darkQuery();
  const onSystemChange = () => {
    if (readPreference() === "system") applyTheme("system");
    onChange();
  };
  query.addEventListener("change", onSystemChange);
  return () => {
    listeners.delete(onChange);
    query.removeEventListener("change", onSystemChange);
  };
}

export function useThemePreference(): ThemePreference {
  // The server can't know the preference; "system" is the hydration snapshot.
  return useSyncExternalStore(subscribe, readPreference, () => "system");
}

/**
 * Mounted once in the root layout. In development, React's Strict Mode
 * remount resets <html> attributes, so re-apply before paint. In production
 * this is a no-op, because the head script already did it. It also follows
 * OS theme changes while the preference is "system".
 */
export function ThemeSync(): null {
  useLayoutEffect(() => applyTheme(readPreference()), []);
  useSyncExternalStore(subscribe, readPreference, () => "system");
  return null;
}
