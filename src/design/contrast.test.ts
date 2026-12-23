import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";

/**
 * "WCAG AA contrast in both themes" is a claim, so it gets a test.
 * This reads the real token file and checks every text/background pairing
 * the components use. Change a colour in globals.css and this re-checks it.
 */

const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

function tokensIn(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`No "${selector}" block in globals.css`);
  const block = css.slice(start, css.indexOf("\n}", start));
  const tokens: Record<string, string> = {};
  for (const [, name, value] of block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/gi)) {
    tokens[name!] = value!.toLowerCase();
  }
  return tokens;
}

const themes = {
  light: tokensIn(":root"),
  dark: tokensIn('[data-theme="dark"]'),
};

// WCAG 1.4.3: body text needs 4.5:1.
const TEXT_PAIRS: [fg: string, bg: string][] = [
  ...["ink", "muted", "primary", "accent", "positive", "negative", "warning"].flatMap((fg) =>
    ["bg", "surface", "surface-sunken"].map((bg) => [fg, bg] as [string, string]),
  ),
  ["on-primary", "primary"],
  ["on-primary", "primary-hover"],
  ["surface", "negative"], // danger button and swipe action
  ["bg", "ink"], // toast (inverted)
  ["muted", "surface-sunken"],
  ["primary", "primary-soft"],
  ["ink", "primary-soft"],
  ["positive", "positive-soft"],
  ["negative", "negative-soft"],
  ["warning", "warning-soft"],
  ["ink", "positive-soft"],
  ["ink", "negative-soft"],
  ["ink", "warning-soft"],
];

// WCAG 1.4.11: control boundaries and focus indicators need 3:1.
const UI_PAIRS: [fg: string, bg: string][] = [
  ["border-strong", "bg"],
  ["border-strong", "surface"],
  ["primary", "bg"],
  ["primary", "surface"],
];

describe.each(Object.entries(themes))("%s theme", (_name, tokens) => {
  it("defines every token the pairs refer to", () => {
    const needed = new Set([...TEXT_PAIRS, ...UI_PAIRS].flat());
    const missing = [...needed].filter((t) => !tokens[t]);
    expect(missing).toEqual([]);
  });

  it.each(TEXT_PAIRS)("text %s on %s is at least 4.5:1", (fg, bg) => {
    expect(contrastRatio(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(UI_PAIRS)("UI %s on %s is at least 3:1", (fg, bg) => {
    expect(contrastRatio(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(3);
  });
});

describe("contrastRatio", () => {
  it("matches known values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#123456", "#123456")).toBe(1);
  });

  it("accepts the short #rgb form that minifiers produce", () => {
    expect(contrastRatio("#fff", "#000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#abc", "#aabbcc")).toBe(1);
  });

  it("rejects anything else", () => {
    expect(() => contrastRatio("white", "#000")).toThrow(/Expected/);
  });
});
