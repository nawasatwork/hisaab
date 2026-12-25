import type { Metadata } from "next";
import Link from "next/link";
import { OfflineIcon } from "@/components/ui/icons";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Needs a connection", robots: { index: false } };

/**
 * Shown by the service worker (src/pwa/sw.ts) for a screen it has no copy
 * of while there's no signal. Fully static, so the service worker keeps one
 * copy from install. "Your groups" works offline if you've opened it before.
 */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-[70dvh] max-w-md flex-col items-center justify-center px-6 text-center">
      <span className="mb-4 text-muted" aria-hidden>
        <OfflineIcon size={32} />
      </span>
      <h1 className="text-2xl font-semibold tracking-tight">This screen needs a connection</h1>
      <p className="mt-2 text-[15px] text-muted">
        You&apos;re offline. Groups you&apos;ve opened on this phone still work, and anything you
        add is sent when you&apos;re back online.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href="/groups"
          className="inline-flex h-11 items-center rounded-control bg-primary px-5 font-medium text-on-primary"
        >
          Your groups
        </Link>
        <RetryButton />
      </div>
    </main>
  );
}
