import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  describeViewing,
  othersViewing,
  PASS_MARGIN_MS,
  passUsable,
  RECONNECT_BASE_MS,
  RECONNECT_MAX_MS,
  reconnectDelay,
  shouldRefresh,
} from "./client-logic";
import { parseServerMessage, uniquePresence } from "./protocol";

const RUNS = { numRuns: 2_000 };

describe("reconnectDelay", () => {
  it("stays between half and all of an exponential step, never above the cap", () => {
    fc.assert(
      fc.property(fc.nat(1_000), fc.double({ min: 0, max: 1, noNaN: true }), (attempt, r) => {
        const step = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(attempt, 10));
        const delay = reconnectDelay(attempt, r);
        return delay >= Math.floor(step / 2) && delay <= step && delay <= RECONNECT_MAX_MS;
      }),
      RUNS,
    );
  });

  it("grows with each attempt until the cap", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((a) => reconnectDelay(a, 1))).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000,
    ]);
  });
});

describe("passUsable", () => {
  it("reuses a pass across retries until it's within a minute of expiring", () => {
    const now = 1_000_000;
    expect(passUsable(now + 5 * 60_000, now)).toBe(true);
    expect(passUsable(now + PASS_MARGIN_MS + 1, now)).toBe(true);
    expect(passUsable(now + PASS_MARGIN_MS, now)).toBe(false);
    expect(passUsable(now - 1, now)).toBe(false);
  });
});

describe("shouldRefresh", () => {
  /**
   * The screen model: a nudge stream (duplicated, reordered, late) and a
   * screen that re-reads the server's latest seq when asked. Whatever the
   * order, the screen ends at the newest seq, and never re-reads for a nudge
   * it already reflects.
   */
  it("ends at the newest seq whatever the order, duplicates or delays", () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat(50), { minLength: 1, maxLength: 30 }),
        fc.nat(50),
        (nudges, start) => {
          let rendered = start;
          let refreshes = 0;
          for (const seq of nudges) {
            if (shouldRefresh({ type: "changed", kind: "ledger", seq }, rendered)) {
              refreshes++;
              // The re-read shows at least this nudge's seq.
              rendered = Math.max(rendered, seq);
            }
          }
          const newest = Math.max(start, ...nudges);
          const distinctNewer = new Set(nudges.filter((s) => s > start)).size;
          return rendered === newest && refreshes <= distinctNewer;
        },
      ),
      RUNS,
    );
  });

  it("skips your own change, already on screen, and always re-reads member changes", () => {
    expect(shouldRefresh({ type: "changed", kind: "ledger", seq: 7 }, 7)).toBe(false);
    expect(shouldRefresh({ type: "changed", kind: "ledger", seq: 8 }, 7)).toBe(true);
    expect(shouldRefresh({ type: "changed", kind: "members", seq: 0 }, 7)).toBe(true);
  });
});

describe("presence", () => {
  const ayesha = { id: "a", name: "Ayesha" };
  const bilal = { id: "b", name: "Bilal" };
  const zara = { id: "z", name: "Zara" };

  it("counts a person with two tabs once, and leaves you out", () => {
    expect(othersViewing([ayesha, bilal, bilal, zara], "a")).toEqual([bilal, zara]);
    expect(uniquePresence([zara, bilal, zara, ayesha])).toEqual([ayesha, bilal, zara]);
  });

  it("says who's viewing in plain words", () => {
    expect(describeViewing([])).toBe("");
    expect(describeViewing(["Bilal"])).toBe("Bilal is viewing");
    expect(describeViewing(["Bilal", "Zara"])).toBe("Bilal and Zara are viewing");
    expect(describeViewing(["Bilal", "Zara", "Hamza"])).toBe("Bilal, Zara and 1 other are viewing");
    expect(describeViewing(["Bilal", "Zara", "Hamza", "Ali"])).toBe(
      "Bilal, Zara and 2 others are viewing",
    );
  });
});

describe("parseServerMessage", () => {
  it("accepts the two message shapes and nothing else", () => {
    expect(parseServerMessage('{"type":"changed","kind":"ledger","seq":3}')).toEqual({
      type: "changed",
      kind: "ledger",
      seq: 3,
    });
    expect(
      parseServerMessage('{"type":"presence","members":[{"id":"a","name":"A"},{"id":1}]}'),
    ).toEqual({ type: "presence", members: [{ id: "a", name: "A" }] });
    for (const junk of [
      "pong",
      "{}",
      '{"type":"changed","kind":"ledger","seq":-1}',
      '{"type":"changed","kind":"ledger","seq":1.5}',
      '{"type":"changed","kind":"other","seq":1}',
      '{"type":"presence","members":"x"}',
      42,
      null,
    ]) {
      expect(parseServerMessage(junk)).toBeNull();
    }
  });
});
