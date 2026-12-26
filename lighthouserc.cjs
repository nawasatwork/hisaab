/**
 * Lighthouse in CI (ADR 0013), on the phones and networks Hisaab is for:
 * Lighthouse's "regular 3G" preset (300 ms round trip, 700 kbps) with the
 * CPU slowed 6x, for a low-end Android phone. Lighthouse's default mobile
 * profile is a fast 4G line and a 4x slowdown.
 *
 * Pages: the home page and the design page (motion-heavy), and, signed in, your groups and a busy group
 * (6 people, 150 expenses), made by scripts/perf/seed.ts before this runs.
 * Without the seed (e.g. run by hand), only those two are measured.
 *
 * Budgets are set from measured runs with headroom for CI machines varying
 * (see docs/PROGRESS.md for the numbers they came from).
 */
// Lighthouse CI loads its config with require(), so this file is CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("node:fs");

const BASE = process.env.PERF_BASE_URL ?? "http://localhost:3000";
const seeded = fs.existsSync(".perf/session.json")
  ? JSON.parse(fs.readFileSync(".perf/session.json", "utf8"))
  : null;

const urls = [`${BASE}/`, `${BASE}/design`];
if (seeded) urls.push(`${BASE}/groups`, `${BASE}${seeded.groupPath}`);

module.exports = {
  ci: {
    collect: {
      url: urls,
      numberOfRuns: 3,
      settings: {
        formFactor: "mobile",
        throttlingMethod: "devtools",
        throttling: {
          rttMs: 300,
          throughputKbps: 700,
          requestLatencyMs: 1125,
          downloadThroughputKbps: 630,
          uploadThroughputKbps: 630,
          cpuSlowdownMultiplier: 6,
        },
        // The seeded person's session. Harmless on the home page.
        ...(seeded ? { extraHeaders: JSON.stringify({ Cookie: seeded.cookie }) } : {}),
      },
    },
    // Medians of the 3 runs. The same code measured very differently on two
    // CI runs (busy group blocking time 209 ms, then 657 ms; PROGRESS.md, M7),
    // and the development laptop sits in between (up to ~830 ms). Budgets
    // sit above that spread so a slow runner doesn't fail a good change,
    // and still fail on a real step back (the busy group was 1,308 ms
    // before M7's fixes).
    assert: {
      aggregationMethod: "median",
      assertions: {
        "categories:accessibility": ["error", { minScore: 0.95 }],
        "categories:best-practices": ["warn", { minScore: 0.9 }],
        "largest-contentful-paint": ["error", { maxNumericValue: 4500 }],
        "total-blocking-time": ["error", { maxNumericValue: 900 }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.05 }],
        "resource-summary:script:size": ["error", { maxNumericValue: 300 * 1024 }],
      },
    },
    upload: {
      target: "filesystem",
      outputDir: ".lighthouseci",
    },
  },
};
