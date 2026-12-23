import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-site paths, with query and hash", () => {
    expect(safeNext("/groups/abc?tab=members#top")).toBe("/groups/abc?tab=members#top");
    expect(safeNext("/join/tok_123")).toBe("/join/tok_123");
  });

  it("refuses anything that could leave the site", () => {
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "evil.example",
      "",
      null,
      undefined,
    ]) {
      expect(safeNext(bad), String(bad)).toBe("/groups");
    }
  });

  it("uses the given fallback", () => {
    expect(safeNext(null, "/welcome")).toBe("/welcome");
  });
});
