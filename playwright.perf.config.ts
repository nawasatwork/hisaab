import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Measurements, not tests (ADR 0013): same servers and phone as the e2e
 * suite, but its own folder, so they never run with it. Results are printed;
 * docs/PROGRESS.md records them.
 *
 * Usage: pnpm exec playwright test --config playwright.perf.config.ts
 */
export default defineConfig({
  ...base,
  testDir: "tests/perf",
  retries: 0,
  workers: 1,
  reporter: "list",
});
