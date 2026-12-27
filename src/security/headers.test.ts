import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, realtimeSocketOrigin, securityHeaders } from "./headers";

const directive = (csp: string, name: string) =>
  csp
    .split("; ")
    .find((d) => d.startsWith(`${name} `) || d === name)
    ?.split(" ")
    .slice(1);

const production = {
  NODE_ENV: "production",
  VERCEL: "1",
  REALTIME_URL: "https://hisaab-realtime.example.workers.dev/",
};

describe("content security policy", () => {
  it("lets the browser talk only to this site and the real-time service", () => {
    const csp = contentSecurityPolicy(production);
    expect(directive(csp, "default-src")).toEqual(["'self'"]);
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "wss://hisaab-realtime.example.workers.dev",
    ]);
  });

  it("forbids framing, plugins, base tags and forms to other sites", () => {
    const csp = contentSecurityPolicy(production);
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'none'"]);
    expect(directive(csp, "form-action")).toEqual(["'self'"]);
  });

  it("allows eval only in development", () => {
    expect(directive(contentSecurityPolicy(production), "script-src")).not.toContain(
      "'unsafe-eval'",
    );
    expect(
      directive(contentSecurityPolicy({ ...production, NODE_ENV: "development" }), "script-src"),
    ).toContain("'unsafe-eval'");
  });

  it("upgrades insecure requests only where the site is served over HTTPS", () => {
    expect(contentSecurityPolicy(production)).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy({ NODE_ENV: "production" })).not.toContain(
      "upgrade-insecure-requests",
    );
  });
});

describe("real-time socket origin", () => {
  it("is the configured service, over ws or wss", () => {
    expect(realtimeSocketOrigin(production)).toBe("wss://hisaab-realtime.example.workers.dev");
    expect(realtimeSocketOrigin({ REALTIME_URL: "http://127.0.0.1:9000/x" })).toBe(
      "ws://127.0.0.1:9000",
    );
  });

  it("is the local test service off Vercel, and nothing on Vercel without one", () => {
    expect(realtimeSocketOrigin({})).toBe("ws://127.0.0.1:8787");
    expect(realtimeSocketOrigin({ VERCEL: "1" })).toBeNull();
  });
});

it("sends the standard hardening headers", () => {
  const names = securityHeaders(production).map((h) => h.key);
  expect(names).toEqual(
    expect.arrayContaining([
      "Content-Security-Policy",
      "Strict-Transport-Security",
      "X-Content-Type-Options",
      "Referrer-Policy",
      "X-Frame-Options",
      "Permissions-Policy",
    ]),
  );
});
