"use client";

import Link from "next/link";
import { useEffect } from "react";
import { reportClientError } from "@/monitoring/client";

/**
 * A screen that failed to render. Errors that came from the server carry a
 * digest and were already reported there; the rest are reported from here.
 */
export default function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const fromServer = error instanceof Error && "digest" in error && Boolean(error.digest);
    if (!fromServer) reportClientError(error, "render");
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-center justify-center px-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="mt-2 text-[15px] text-muted">
        This screen hit a problem. Your data is safe: anything you added is still on this phone or
        already saved. We&apos;ve been told about it.
      </p>
      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={() => retry()}
          className="inline-flex h-11 items-center rounded-control bg-primary px-5 font-medium text-on-primary"
        >
          Try again
        </button>
        <Link
          href="/groups"
          className="inline-flex h-11 items-center rounded-control border border-line px-5 font-medium"
        >
          Your groups
        </Link>
      </div>
    </main>
  );
}
