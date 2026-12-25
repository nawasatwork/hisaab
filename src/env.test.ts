import { describe, expect, it } from "vitest";
import { parseServerEnv, resolveBaseUrl } from "./env";

const valid = {
  NODE_ENV: "production",
  // Shaped like the Neon integration's injected URL: owner credentials, pooled host.
  DATABASE_URL:
    "postgresql://neondb_owner:owner-secret@ep-cool-name-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  APP_DB_PASSWORD: "a-long-app-password-123",
  AUTH_DB_PASSWORD: "a-long-auth-password-456",
  BETTER_AUTH_SECRET: "x".repeat(32),
  GMAIL_USER: "hisaab.codes@example.test",
  GMAIL_APP_PASSWORD: "app-password",
};

describe("parseServerEnv", () => {
  it("accepts a complete environment", () => {
    expect(parseServerEnv(valid).NODE_ENV).toBe("production");
  });

  it("defaults NODE_ENV to development", () => {
    expect(parseServerEnv({ ...valid, NODE_ENV: undefined }).NODE_ENV).toBe("development");
  });

  it("rejects a missing DATABASE_URL and names it", () => {
    expect(() => parseServerEnv({ ...valid, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  });

  it("rejects a non-Postgres URL", () => {
    expect(() => parseServerEnv({ ...valid, DATABASE_URL: "mysql://u:p@localhost/db" })).toThrow(
      /DATABASE_URL/,
    );
  });

  it("rejects a short app password", () => {
    expect(() => parseServerEnv({ ...valid, APP_DB_PASSWORD: "short" })).toThrow(/APP_DB_PASSWORD/);
  });

  it("reports every problem at once", () => {
    let message = "";
    try {
      parseServerEnv({ NODE_ENV: "staging" });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/NODE_ENV/);
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).toMatch(/APP_DB_PASSWORD/);
  });
});

describe("appDatabaseUrl", () => {
  const app = new URL(parseServerEnv(valid).appDatabaseUrl);

  it("always connects as hisaab_app, never with the injected owner credentials", () => {
    expect(app.username).toBe("hisaab_app");
    expect(app.password).toBe(valid.APP_DB_PASSWORD);
    expect(app.toString()).not.toContain("owner-secret");
    expect(app.toString()).not.toContain("neondb_owner");
  });

  it("keeps the host, database and connection options", () => {
    expect(app.host).toBe("ep-cool-name-pooler.ap-southeast-1.aws.neon.tech");
    expect(app.pathname).toBe("/neondb");
    // Neon's "require" made explicit: node-postgres already verifies fully.
    expect(app.searchParams.get("sslmode")).toBe("verify-full");
  });

  it("URL-encodes passwords with special characters", () => {
    const tricky = "p@ss:w/rd#with?chars";
    const url = new URL(parseServerEnv({ ...valid, APP_DB_PASSWORD: tricky }).appDatabaseUrl);
    expect(decodeURIComponent(url.password)).toBe(tricky);
  });
});

describe("authDatabaseUrl", () => {
  it("connects Better Auth as hisaab_auth, never as the owner or the app", () => {
    const url = new URL(parseServerEnv(valid).authDatabaseUrl);
    expect(url.username).toBe("hisaab_auth");
    expect(url.password).toBe(valid.AUTH_DB_PASSWORD);
    expect(url.host).toBe("ep-cool-name-pooler.ap-southeast-1.aws.neon.tech");
  });
});

describe("auth settings", () => {
  it("requires a 32+ character auth secret", () => {
    expect(() => parseServerEnv({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });

  it("enables Google only when both id and secret are set", () => {
    expect(parseServerEnv(valid).googleEnabled).toBe(false);
    expect(
      parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })
        .googleEnabled,
    ).toBe(true);
    expect(() => parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: "id" })).toThrow(/GOOGLE/);
  });

  it("turns live updates on only with both the service URL and a 32+ character secret", () => {
    expect(parseServerEnv(valid).realtime).toBeNull();
    const on = {
      ...valid,
      REALTIME_URL: "https://hisaab-realtime.example.workers.dev/",
      REALTIME_SECRET: "s".repeat(32),
    };
    expect(parseServerEnv(on).realtime).toEqual({
      url: "https://hisaab-realtime.example.workers.dev",
      secret: "s".repeat(32),
    });
    expect(() => parseServerEnv({ ...on, REALTIME_SECRET: undefined })).toThrow(/REALTIME/);
    expect(() => parseServerEnv({ ...on, REALTIME_SECRET: "short" })).toThrow(/REALTIME_SECRET/);
  });

  it("needs Gmail credentials for SMTP", () => {
    expect(() => parseServerEnv({ ...valid, GMAIL_APP_PASSWORD: undefined })).toThrow(/GMAIL/);
  });

  it("allows the file transport in tests but never in production", () => {
    const fileEnv = {
      ...valid,
      GMAIL_USER: undefined,
      GMAIL_APP_PASSWORD: undefined,
      EMAIL_TRANSPORT: "file",
    };
    expect(parseServerEnv(fileEnv).EMAIL_TRANSPORT).toBe("file");
    expect(() => parseServerEnv({ ...fileEnv, VERCEL_ENV: "production" })).toThrow(
      /EMAIL_TRANSPORT/,
    );
  });
});

describe("resolveBaseUrl", () => {
  it("uses the stable production domain in production, so OAuth redirects match", () => {
    expect(
      resolveBaseUrl({
        VERCEL_ENV: "production",
        VERCEL_URL: "hisaab-abc123.vercel.app",
        VERCEL_PROJECT_PRODUCTION_URL: "hisaab-cyan-zeta.vercel.app",
      }),
    ).toBe("https://hisaab-cyan-zeta.vercel.app");
  });

  it("uses the branch URL on previews, and localhost otherwise", () => {
    expect(
      resolveBaseUrl({
        VERCEL_ENV: "preview",
        VERCEL_URL: "hisaab-abc123.vercel.app",
        VERCEL_BRANCH_URL: "hisaab-git-m2.vercel.app",
      }),
    ).toBe("https://hisaab-git-m2.vercel.app");
    expect(resolveBaseUrl({})).toBe("http://localhost:3000");
  });

  it("prefers an explicit BETTER_AUTH_URL and normalises it to an origin", () => {
    expect(resolveBaseUrl({ BETTER_AUTH_URL: "http://localhost:3100/some/path" })).toBe(
      "http://localhost:3100",
    );
  });
});

describe("explicitSslMode", () => {
  it("spells out verify-full where node-postgres already uses it, and leaves the rest alone", async () => {
    const { explicitSslMode } = await import("./env");
    expect(explicitSslMode("postgres://u:p@h/db?sslmode=require")).toBe(
      "postgres://u:p@h/db?sslmode=verify-full",
    );
    expect(explicitSslMode("postgres://u:p@h/db?sslmode=disable")).toBe(
      "postgres://u:p@h/db?sslmode=disable",
    );
    expect(explicitSslMode("postgres://u:p@localhost:54329/db")).toBe(
      "postgres://u:p@localhost:54329/db",
    );
  });
});
