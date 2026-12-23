import { describe, expect, it } from "vitest";
import { AppError, toAppError } from "./errors";

describe("toAppError", () => {
  it("maps the database's custom SQLSTATEs to kinds, with a readable sentence", () => {
    const error = toAppError({ code: "HA403", message: "only admins can do that" });
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ kind: "forbidden", message: "Only admins can do that." });
    expect(toAppError({ code: "HA404", message: "x" })?.kind).toBe("not_found");
    expect(toAppError({ code: "HA409", message: "x" })?.kind).toBe("conflict");
    expect(toAppError({ code: "HA422", message: "x" })?.kind).toBe("invalid");
    expect(toAppError({ code: "HA401", message: "x" })?.kind).toBe("unauthenticated");
  });

  it("finds the Postgres error inside Drizzle's wrapper", () => {
    const wrapped = new Error("Failed query", {
      cause: { code: "HA409", message: "a group needs at least one admin" },
    });
    expect(toAppError(wrapped)?.kind).toBe("conflict");
  });

  it("leaves real failures alone", () => {
    expect(toAppError({ code: "42501", message: "permission denied" })).toBeUndefined();
    expect(toAppError(new Error("connection refused"))).toBeUndefined();
    expect(toAppError(null)).toBeUndefined();
  });
});
