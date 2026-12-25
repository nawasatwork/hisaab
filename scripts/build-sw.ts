import { build } from "esbuild";

/**
 * Compiles the service worker (src/pwa/sw.ts) to public/sw.js, before
 * `next build` (ADR 0013).
 *
 * The release goes in a banner comment. Browsers check /sw.js for changes
 * (on each page load and when the app comes back to the front); different
 * bytes mean a new release, which is what makes "New version available"
 * appear. Same commit, same bytes: a redeploy without code changes doesn't
 * ask anyone to refresh.
 */

const release =
  process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? `local-${Date.now()}`;

build({
  entryPoints: ["src/pwa/sw.ts"],
  outfile: "public/sw.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  legalComments: "none",
  banner: { js: `/* Hisaab service worker, release ${release} */` },
  logLevel: "warning",
}).then(
  () => console.warn(`Service worker built for release ${release}.`),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
