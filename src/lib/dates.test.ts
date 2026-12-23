import { describe, expect, it } from "vitest";
import { formatDay, localToday } from "./dates";

describe("calendar days", () => {
  it("formats today in local time, never UTC", () => {
    // 1 Jan, 00:30 local: UTC may still be 31 Dec, the local day is not.
    expect(localToday(new Date(2026, 0, 1, 0, 30))).toBe("2026-01-01");
  });

  it("shows the year only when it isn't this year", () => {
    const now = new Date(2026, 11, 23);
    expect(formatDay("2026-12-20", now)).toBe("20 Dec");
    expect(formatDay("2025-03-05", now)).toBe("5 Mar 2025");
  });
});
