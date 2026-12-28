"use client";

import { Analytics } from "@vercel/analytics/next";
import { anonymizeEvent } from "./analytics";

/**
 * Vercel Web Analytics, only in builds deployed on Vercel: elsewhere the
 * script it loads doesn't exist (ADR 0014).
 */
export function PageAnalytics() {
  if (process.env.NEXT_PUBLIC_DEPLOY_ENV === "local") return null;
  return <Analytics beforeSend={anonymizeEvent} />;
}
