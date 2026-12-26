import { build } from "esbuild";
import { chromium } from "@playwright/test";

/**
 * How long settle-up suggestions take in a browser on a slow phone CPU
 * (ADR 0013): the worst case (the most people the exact method handles,
 * everyone owed or owing) run 50 times in Chromium, with the CPU slowed
 * 1x and 6x. The code is the app's own, bundled as the browser gets it.
 *
 * Usage: pnpm exec tsx scripts/perf/suggest-in-browser.ts
 */

const RUNS = 50;

const entry = `
  import { suggestPayments, OPTIMAL_LIMIT } from "./src/domain/settle";
  globalThis.measure = (runs) => {
    const ids = Array.from({ length: OPTIMAL_LIMIT }, (_, i) => "p" + String(i).padStart(2, "0"));
    const b = Object.fromEntries(ids.map((id, i) => [id, (i + 1) * 1000 * (i % 2 ? -1 : 1)]));
    b[ids.at(-1)] -= Object.values(b).reduce((s, v) => s + v, 0);
    const times = [];
    for (let r = 0; r < runs; r++) {
      const t = performance.now();
      suggestPayments(b);
      times.push(performance.now() - t);
    }
    return { people: OPTIMAL_LIMIT, times };
  };
`;

async function main() {
  const bundled = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "ts" },
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    minify: true,
    write: false,
    alias: { "@": "./src" },
  });
  const script = bundled.outputFiles[0]!.text;

  const browser = await chromium.launch();
  for (const rate of [1, 6]) {
    const page = await browser.newPage();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await page.addScriptTag({ content: script });
    const { people, times } = await page.evaluate(
      (runs) =>
        (
          globalThis as unknown as { measure: (n: number) => { people: number; times: number[] } }
        ).measure(runs),
      RUNS,
    );
    const sorted = [...times].sort((a, b) => a - b);
    const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
    console.warn(
      `${people} people, CPU ${rate}x: median ${at(0.5).toFixed(2)} ms, p90 ${at(0.9).toFixed(2)} ms, max ${sorted.at(-1)!.toFixed(2)} ms (${RUNS} runs)`,
    );
    await page.close();
  }
  await browser.close();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
