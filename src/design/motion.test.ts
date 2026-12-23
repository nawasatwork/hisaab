import { describe, expect, it } from "vitest";
import { dampingRatio, springs } from "./motion";

describe("motion tokens", () => {
  it.each(Object.entries(springs))(
    "%s spring is critically damped or overdamped (never overshoots)",
    (_name, spring) => {
      expect(dampingRatio(spring)).toBeGreaterThanOrEqual(1);
    },
  );

  it("is ordered from fastest to slowest", () => {
    // Natural frequency sqrt(k/m): higher is faster.
    const speed = (s: (typeof springs)[keyof typeof springs]) => Math.sqrt(s.stiffness / s.mass);
    expect(speed(springs.snappy)).toBeGreaterThan(speed(springs.smooth));
    expect(speed(springs.smooth)).toBeGreaterThan(speed(springs.gentle));
  });
});
