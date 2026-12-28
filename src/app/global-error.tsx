"use client";

import { useEffect } from "react";
import { reportClientError } from "@/monitoring/client";

/**
 * The root layout itself failed: this replaces the whole document, without
 * the app's styles, so it styles itself (plain, both colour schemes).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const fromServer = error instanceof Error && "digest" in error && Boolean(error.digest);
    if (!fromServer) reportClientError(error, "root");
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          fontFamily: "system-ui, sans-serif",
          colorScheme: "light dark",
          textAlign: "center",
          padding: 24,
        }}
      >
        <title>Something went wrong · Hisaab</title>
        <main style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
          <p style={{ opacity: 0.75, lineHeight: 1.5 }}>
            Hisaab hit a problem. Your data is safe, and we&apos;ve been told about it.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ minHeight: 44, padding: "0 20px", borderRadius: 10, font: "inherit" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
