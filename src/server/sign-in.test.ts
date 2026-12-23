import { AsyncLocalStorage } from "node:async_hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * requestSignInCode must tell the person when the email didn't go out.
 * (Regression: Better Auth swallows errors thrown while sending, so the first
 * version answered "check your email" even when Gmail refused our login.)
 */

const handOver = new AsyncLocalStorage<{ email: string; otp: string }[]>();
const sendVerificationOTP = vi.fn();
const sendEmail = vi.fn();
const enforceRateLimit = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("./auth", () => ({
  codeHandOver: handOver,
  SIGN_IN_LIMITS: {
    codeRequestsPerEmail: { window: 600, max: 5 },
    codeRequestsPerIp: { window: 600, max: 30 },
  },
  getAuth: () => ({ api: { sendVerificationOTP } }),
}));
vi.mock("./email", () => ({
  sendEmail: (...args: unknown[]) => sendEmail(...args),
  signInCodeEmail: (to: string, code: string) => ({ to, subject: `${code} is your Hisaab code` }),
}));
vi.mock("./groups", () => ({
  clientIp: async () => "203.0.113.7",
  enforceRateLimit: (...args: unknown[]) => enforceRateLimit(...args),
}));

const { requestSignInCode } = await import("./sign-in");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Better Auth generates a code and calls our callback, which hands it over.
  sendVerificationOTP.mockImplementation(async ({ body }: { body: { email: string } }) => {
    handOver.getStore()?.push({ email: body.email, otp: "123456" });
  });
  sendEmail.mockResolvedValue(undefined);
  enforceRateLimit.mockResolvedValue(undefined);
});

describe("requestSignInCode", () => {
  it("sends the code Better Auth generated, to the normalised address", async () => {
    expect(await requestSignInCode("  Ayesha@Example.com ")).toEqual({ ok: true });
    expect(sendEmail).toHaveBeenCalledWith({
      to: "ayesha@example.com",
      subject: "123456 is your Hisaab code",
    });
    expect(enforceRateLimit).toHaveBeenCalledWith("otp:email:ayesha@example.com", 600, 5);
    expect(enforceRateLimit).toHaveBeenCalledWith("otp:ip:203.0.113.7", 600, 30);
  });

  it("says so when the email can't be sent (e.g. Gmail rejects our login)", async () => {
    sendEmail.mockRejectedValue(
      Object.assign(new Error("Invalid login: 535-5.7.8"), { code: "EAUTH" }),
    );
    const result = await requestSignInCode("ayesha@example.com");
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/couldn't send the email/) });
    // The SMTP details go to the logs, never to the person.
    expect(JSON.stringify(result)).not.toMatch(/535|EAUTH/);
  });

  it("says so when no code was produced", async () => {
    sendVerificationOTP.mockResolvedValue(undefined);
    expect(await requestSignInCode("ayesha@example.com")).toMatchObject({ ok: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses when rate-limited, before creating a code", async () => {
    const { AppError } = await import("@/db/errors");
    enforceRateLimit.mockRejectedValueOnce(new AppError("rate_limited", "slow down"));
    expect(await requestSignInCode("ayesha@example.com")).toEqual({
      ok: false,
      error: expect.stringMatching(/Too many codes/),
    });
    expect(sendVerificationOTP).not.toHaveBeenCalled();
  });

  it("rejects malformed addresses without touching anything", async () => {
    expect(await requestSignInCode("not-an-email")).toMatchObject({ ok: false });
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });
});
