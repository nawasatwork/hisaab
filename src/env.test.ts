import { describe, expect, it } from "vitest";
import { parseServerEnv } from "./env";

const valid = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://hisaab_app:secret@localhost:5432/hisaab",
};

describe("parseServerEnv", () => {
  it("accepts a complete environment", () => {
    expect(parseServerEnv(valid).DATABASE_URL).toBe(valid.DATABASE_URL);
  });

  it("defaults NODE_ENV to development", () => {
    expect(parseServerEnv({ DATABASE_URL: valid.DATABASE_URL }).NODE_ENV).toBe("development");
  });

  it("rejects a missing DATABASE_URL and names it", () => {
    expect(() => parseServerEnv({ NODE_ENV: "production" })).toThrow(/DATABASE_URL/);
  });

  it("rejects a non-Postgres URL", () => {
    expect(() => parseServerEnv({ ...valid, DATABASE_URL: "mysql://u:p@localhost/db" })).toThrow(
      /DATABASE_URL/,
    );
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
  });
});
