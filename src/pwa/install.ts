"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether, and how, this browser can install Hisaab (ADR 0013).
 *
 *   prompt     Chrome/Edge/Samsung on Android (and desktop): the browser
 *              offered an install prompt, which we keep for the menu item
 *   ios        Safari on iPhone/iPad: no prompt exists; we explain
 *              Share → Add to Home Screen instead
 *   installed  already running as the installed app
 *   none       nothing to offer (e.g. Firefox desktop)
 *
 * We never show a banner or nag: one item in the account menu.
 */

export type InstallState = "prompt" | "ios" | "installed" | "none";

type PromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

let deferred: PromptEvent | null = null;
let installedNow = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault(); // no mini-infobar; the menu item offers it instead
    deferred = event as PromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installedNow = true;
    notify();
  });
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  // iPadOS reports itself as a Mac; touch gives it away.
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

function current(): InstallState {
  if (installedNow || isStandalone()) return "installed";
  if (deferred) return "prompt";
  if (isIos()) return "ios";
  return "none";
}

function subscribe(listener: () => void) {
  listen();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Start listening early (from the root layout), so a prompt fired before the menu opens isn't missed. */
export const startInstallListener = listen;

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribe, current, () => "none");
}

/** Show the browser's install prompt. The browser allows this once per prompt event. */
export async function promptInstall(): Promise<void> {
  const event = deferred;
  if (!event) return;
  deferred = null;
  notify();
  await event.prompt();
  await event.userChoice;
}
