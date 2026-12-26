"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  UPDATE_CHECK_MS,
  applyUpdate,
  registerServiceWorker,
  reportVisit,
  watchForUpdate,
} from "./client";
import { startInstallListener } from "./install";

/** How long a screen shows before the worker is asked to save it. */
const VISIT_DELAY_MS = 3000;

/**
 * Mounted once in the root layout (ADR 0013): registers the service worker
 * in production builds, tells it each screen you open, and shows "New
 * version available" when a release is waiting.
 *
 * Not in `next dev`: a worker serving saved files fights hot reload.
 */
export function AppUpdates() {
  const pathname = usePathname();
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [updateReady, setUpdateReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    startInstallListener();
    if (process.env.NODE_ENV !== "production") return;
    let stop = () => {};
    let timer: ReturnType<typeof setInterval> | undefined;
    let registrationRef: ServiceWorkerRegistration | null = null;
    // Each time the app comes back to the front, and every half hour while open.
    const check = () => {
      if (document.visibilityState === "visible") void registrationRef?.update().catch(() => {});
    };

    void registerServiceWorker().then((reg) => {
      if (!reg) return;
      registrationRef = reg;
      setRegistration(reg);
      stop = watchForUpdate(reg, navigator.serviceWorker, () => setUpdateReady(true));
      timer = setInterval(check, UPDATE_CHECK_MS);
      document.addEventListener("visibilitychange", check);
    });

    return () => {
      stop();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  useEffect(() => {
    if (!registration) return;
    // Once the screen has settled: saving it can mean fetching the page
    // again, and on 3G that would compete with the screen's own start-up.
    const timer = setTimeout(() => void reportVisit(pathname).catch(() => {}), VISIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [registration, pathname]);

  if (!updateReady || !registration) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div
        role="status"
        className="pointer-events-auto flex w-full max-w-md items-center justify-between gap-3 rounded-card bg-surface py-2 pr-2 pl-4 shadow-float"
      >
        <p className="text-[15px] font-medium">New version available</p>
        <Button
          loading={refreshing}
          onClick={() => {
            setRefreshing(true);
            applyUpdate(registration);
          }}
        >
          Refresh
        </Button>
      </div>
    </div>
  );
}
