import { describe, expect, it } from "vitest";
import { anonymizeEvent, anonymizePath } from "./analytics";

describe("analytics addresses", () => {
  it("keep the kind of screen, never ids, invite tokens or query strings", () => {
    const g = "0b6f2c1e-6a3d-4c5e-9f00-112233445566";
    const e = "aa6f2c1e-6a3d-4c5e-9f00-112233445566";
    expect(anonymizePath(`/groups/${g}`)).toBe("/groups/[id]");
    expect(anonymizePath(`/groups/${g}/expenses/${e}`)).toBe("/groups/[id]/expenses/[id]");
    expect(anonymizePath("/join/s3cret-Invite_token")).toBe("/join/[token]");
    expect(anonymizePath("/sign-in?next=/groups/x&email=a@b.co")).toBe("/sign-in");
    expect(anonymizePath("/")).toBe("/");
  });

  it("rewrite the event's URL and keep the rest", () => {
    const out = anonymizeEvent({
      type: "pageview",
      url: "https://hisaab.app/join/tok?ref=wa#x",
    });
    expect(out).toEqual({ type: "pageview", url: "https://hisaab.app/join/[token]" });
  });
});
