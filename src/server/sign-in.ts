"use server";

import { headers } from "next/headers";
import { toAppError } from "@/db/errors";
import { codeHandOver, getAuth, SIGN_IN_LIMITS } from "./auth";
import { sendEmail, signInCodeEmail } from "./email";
import { clientIp, enforceRateLimit } from "./groups";
import { log } from "./log";

export type RequestCodeResult = { ok: true } | { ok: false; error: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Ask for a sign-in code. Better Auth generates and stores it (hashed); we
 * send it and wait, so the person hears right away if delivery failed
 * instead of waiting for an email that will never come.
 */
export async function requestSignInCode(rawEmail: string): Promise<RequestCodeResult> {
  const email = String(rawEmail ?? "")
    .trim()
    .toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) {
    return { ok: false, error: "Enter a full email address." };
  }

  try {
    const { window, max } = SIGN_IN_LIMITS.codeRequestsPerEmail;
    await enforceRateLimit(`otp:email:${email}`, window, max);
    const perIp = SIGN_IN_LIMITS.codeRequestsPerIp;
    await enforceRateLimit(`otp:ip:${await clientIp()}`, perIp.window, perIp.max);
  } catch (error) {
    const known = toAppError(error);
    if (known)
      return { ok: false, error: "Too many codes requested. Wait a few minutes and try again." };
    throw error;
  }

  const handedOver: { email: string; otp: string }[] = [];
  await codeHandOver.run(handedOver, async () =>
    getAuth().api.sendVerificationOTP({
      body: { email, type: "sign-in" },
      headers: await headers(),
    }),
  );
  const code = handedOver.at(-1)?.otp;
  if (!code) {
    await log.error("sign-in.no-code", new Error("Better Auth did not produce a code"));
    return { ok: false, error: "We couldn't create a code just now. Please try again." };
  }

  try {
    await sendEmail(signInCodeEmail(email, code));
  } catch (error) {
    // The details (e.g. Gmail rejecting our credentials) are for the logs,
    // not the person signing in.
    await log.error("sign-in.send-code", error);
    return {
      ok: false,
      error: "We couldn't send the email right now. Try again in a while, or continue with Google.",
    };
  }
  return { ok: true };
}
