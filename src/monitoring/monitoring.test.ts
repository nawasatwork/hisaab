import {
  createEnvelope,
  parseEnvelope,
  serializeEnvelope,
  type Envelope,
  type ErrorEvent,
} from "@sentry/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logLine } from "@/server/log";
import { maskText, scrubEvent, stripUrl } from "./scrub";
import { reportServerError, resetServerMonitoring } from "./server";
import { MAX_ENVELOPE_BYTES, prepareForward } from "./tunnel";

const DSN = "https://abc123@o1.ingest.example.io/42";

const leakyEvent = (): ErrorEvent => ({
  type: undefined,
  message: "Couldn't save for ayesha@example.com: 1500000",
  user: { id: "user-1", email: "ayesha@example.com", ip_address: "203.0.113.9" },
  extra: { description: "Biryani at Ayesha's" },
  contexts: { user: { name: "Ayesha" }, os: { name: "Android" } },
  request: {
    url: "https://hisaab.app/join/secret-invite-token?next=/groups",
    headers: { cookie: "hisaab.session=abc" },
    cookies: { "hisaab.session": "abc" },
    data: { description: "Biryani", amount: 150000 },
  },
  breadcrumbs: [
    { category: "ui.click", message: "button 'Biryani Rs 1,500'" },
    { category: "console", message: "amount 150000" },
    { category: "navigation", data: { from: "/groups?x=1", to: "/groups/g1#top" } },
  ],
  exception: {
    values: [
      {
        type: "Error",
        value: "email taken: bilal@example.com",
        stacktrace: { frames: [{ filename: "a.js", vars: { amount: 150000 } }] },
      },
    ],
  },
});

describe("what an error report may carry", () => {
  it("never who it was: no user, cookies, headers, bodies or extra data", () => {
    const out = scrubEvent(leakyEvent());
    expect(out.user).toBeUndefined();
    expect(out.extra).toBeUndefined();
    expect(out.contexts?.user).toBeUndefined();
    expect(out.contexts?.os).toEqual({ name: "Android" });
    expect(out.request).toEqual({ url: "https://hisaab.app/join/secret-invite-token" });
    const text = JSON.stringify(out);
    expect(text).not.toContain("ayesha@example.com");
    expect(text).not.toContain("bilal@example.com");
    expect(text).not.toContain("Biryani");
    expect(text).not.toContain("150000");
    expect(text).not.toContain("hisaab.session");
  });

  it("keeps where the person went, without query strings", () => {
    expect(scrubEvent(leakyEvent()).breadcrumbs).toEqual([
      { category: "navigation", data: { from: "/groups", to: "/groups/g1" } },
    ]);
  });

  it("keeps the error and where it happened", () => {
    const out = scrubEvent(leakyEvent());
    expect(out.exception?.values?.[0]?.type).toBe("Error");
    expect(out.exception?.values?.[0]?.value).toBe("email taken: [email]");
    expect(out.exception?.values?.[0]?.stacktrace?.frames).toEqual([{ filename: "a.js" }]);
  });

  it("drops a failed query's parameters: they're what someone typed", () => {
    expect(
      maskText("Failed query: select app.add_expense($1, $2)\nparams: Biryani at Ayesha's,150000"),
    ).toBe("Failed query: select app.add_expense($1, $2)\nparams: [removed]");
  });

  it("masks emails and long numbers in free text", () => {
    expect(maskText("to sana.k+1@mail.example.pk about 0300123456")).toBe(
      "to [email] about [number]",
    );
    expect(maskText("row 42 of 1234")).toBe("row 42 of 1234");
    expect(stripUrl("/a?b=c#d")).toBe("/a");
  });
});

/** JSON-only envelopes serialize to a string. */
const browserEnvelope = (items: Envelope[1], header = {}) =>
  serializeEnvelope(
    createEnvelope({ event_id: "e1", dsn: "https://x@evil.example/1", ...header }, items),
  ) as string;

describe("the monitoring tunnel", () => {
  it("passes an error report to our project, scrubbed again, ignoring the browser's DSN", () => {
    const raw = browserEnvelope([[{ type: "event" }, leakyEvent()]] as Envelope[1]);
    const forward = prepareForward(raw, DSN);
    expect(forward?.url).toMatch(/^https:\/\/o1\.ingest\.example\.io\/api\/42\/envelope\/\?/);
    expect(forward?.url).toContain("sentry_key=abc123");
    const [header, items] = parseEnvelope(forward!.body as string);
    expect(JSON.stringify(header)).not.toContain("evil.example");
    const event = items[0]![1] as ErrorEvent;
    expect(event.user).toBeUndefined();
    expect(JSON.stringify(event)).not.toContain("ayesha@example.com");
  });

  it("refuses anything but error reports: sessions, replays, attachments", () => {
    for (const type of ["session", "replay_event", "attachment", "transaction"]) {
      const raw = browserEnvelope([[{ type }, { any: "thing" }]] as unknown as Envelope[1]);
      expect(prepareForward(raw, DSN), type).toBeNull();
    }
  });

  it("refuses garbage, empty envelopes and oversized ones", () => {
    expect(prepareForward("not an envelope", DSN)).toBeNull();
    expect(prepareForward(browserEnvelope([]), DSN)).toBeNull();
    const big = { ...leakyEvent(), message: "x".repeat(MAX_ENVELOPE_BYTES) };
    expect(
      prepareForward(browserEnvelope([[{ type: "event" }, big]] as Envelope[1]), DSN),
    ).toBeNull();
  });

  it("does nothing with a malformed DSN", () => {
    const raw = browserEnvelope([[{ type: "event" }, leakyEvent()]] as Envelope[1]);
    expect(prepareForward(raw, "not a dsn")).toBeNull();
  });
});

describe("structured logs", () => {
  it("are one JSON object with level, event, release and masked error", () => {
    const line = logLine("error", "sign-in.send-code", { attempt: 2 }, new Error("for a@b.co"));
    expect(line).toMatchObject({
      level: "error",
      event: "sign-in.send-code",
      attempt: 2,
      release: "local",
      error: { name: "Error", message: "for [email]" },
    });
    expect(JSON.parse(JSON.stringify(line))).toEqual(line);
  });

  it("mask the message inside the stack too", () => {
    const error = new Error("Failed query: x\nparams: Biryani,a@b.co");
    const line = logLine("error", "q", {}, error);
    expect(line.error?.stack).not.toContain("Biryani");
    expect(line.error?.stack).toContain("params: [removed]");
  });

  it("can't be overwritten by a field named like the line's own keys", () => {
    const line = logLine("info", "x", { level: "error", event: "y" } as never);
    expect(line.level).toBe("info");
    expect(line.event).toBe("x");
  });
});

describe("server reporter", () => {
  const sent: string[] = [];
  beforeEach(() => {
    sent.length = 0;
    resetServerMonitoring();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(String(init.body));
        return new Response(null, { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetServerMonitoring();
  });

  it("sends nothing when Sentry isn't configured", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    await reportServerError(new Error("boom"), { where: "test" });
    expect(sent).toEqual([]);
  });

  it("sends the error, with where it happened, scrubbed, and waits until it has left", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    vi.stubEnv("VERCEL_ENV", "preview");
    await reportServerError(new Error("save failed for ayesha@example.com"), {
      where: "action /groups/[groupId]",
      tags: { routeType: "action" },
    });
    expect(sent).toHaveLength(1);
    const [, items] = parseEnvelope(sent[0]!);
    const event = items[0]![1] as ErrorEvent;
    expect(event.exception?.values?.[0]?.value).toBe("save failed for [email]");
    expect(event.tags).toMatchObject({ where: "action /groups/[groupId]", routeType: "action" });
    expect(event.environment).toBe("preview");
    expect(event.exception?.values?.[0]?.stacktrace?.frames?.length).toBeGreaterThan(0);
  });

  it("a malformed DSN disables reporting instead of throwing", async () => {
    vi.stubEnv("SENTRY_DSN", "nonsense");
    await expect(reportServerError(new Error("boom"), { where: "test" })).resolves.toBeUndefined();
    expect(sent).toEqual([]);
  });
});
