import { defineConfig, devices } from "@playwright/test";
import { E2E_DRILL_TOKEN, E2E_SENTRY_DSN, FAKE_SENTRY_URL } from "./tests/e2e/monitoring-env";

/**
 * E2E runs against a production build (`next start`), not the dev server, so
 * it tests what users get.
 *
 * Set E2E_BASE_URL to test an already-deployed URL (e.g. a Vercel preview)
 * instead of starting a local server.
 */
const externalBaseUrl = process.env.E2E_BASE_URL;
const baseURL = externalBaseUrl ?? "http://localhost:3000";

/**
 * The real-time service runs locally in Cloudflare's own runtime (`wrangler
 * dev`, no account needed), with a test-only secret shared with the app.
 */
const realtimeUrl = "http://127.0.0.1:8787";
const realtimeSecret = "e2e-only-realtime-secret-not-a-real-secret";

/**
 * Error reports go to a stand-in Sentry (tests/e2e/fake-sentry.ts), and the
 * error drill is on with a test-only token (monitoring.spec.ts).
 */

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    // The target user: a small Android phone.
    { name: "mobile-chrome", use: { ...devices["Pixel 7"] } },
  ],
  ...(externalBaseUrl
    ? {}
    : {
        webServer: [
          {
            command: `pnpm --filter hisaab-realtime exec wrangler dev --ip 127.0.0.1 --port 8787 --var REALTIME_SECRET:${realtimeSecret}`,
            url: `${realtimeUrl}/health`,
            env: { WRANGLER_SEND_METRICS: "false" },
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
          },
          {
            command: "pnpm exec tsx tests/e2e/fake-sentry.ts",
            url: `${FAKE_SENTRY_URL}/health`,
            reuseExistingServer: !process.env.CI,
            timeout: 30_000,
          },
          {
            command: "pnpm start",
            url: baseURL,
            env: {
              REALTIME_URL: realtimeUrl,
              REALTIME_SECRET: realtimeSecret,
              SENTRY_DSN: E2E_SENTRY_DSN,
              ERROR_DRILL_TOKEN: E2E_DRILL_TOKEN,
            },
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
          },
        ],
      }),
});
