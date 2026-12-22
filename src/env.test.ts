import { describe, expect, it } from "vitest";
import { parseServerEnv } from "./env";

const valid = {
  NODE_ENV: "production",
  // Shaped like the Neon integration's injected URL: owner credentials, pooled host.
  DATABASE_URL:
    "postgresql://neondb_owner:owner-secret@ep-cool-name-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  APP_DB_PASSWORD: "a-long-app-password-123",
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
    expect(app.searchParams.get("sslmode")).toBe("require");
  });

  it("URL-encodes passwords with special characters", () => {
    const tricky = "p@ss:w/rd#with?chars";
    const url = new URL(parseServerEnv({ ...valid, APP_DB_PASSWORD: tricky }).appDatabaseUrl);
    expect(decodeURIComponent(url.password)).toBe(tricky);
  });
});
