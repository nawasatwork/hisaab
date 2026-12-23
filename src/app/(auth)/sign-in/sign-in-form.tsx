"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { requestSignInCode } from "@/server/sign-in";

type Step = { kind: "email" } | { kind: "code"; email: string };

const RESEND_AFTER_SECONDS = 30;

type AuthError = {
  status?: number | undefined;
  code?: string | undefined;
  message?: string | undefined;
};

function messageFor(error: AuthError | null): string {
  if (!error) return "Something went wrong. Try again.";
  if (error.status === 429) return error.message || "Too many tries. Wait a few minutes.";
  switch (error.code) {
    case "INVALID_OTP":
      return "That code isn't right. Check it and try again.";
    case "OTP_EXPIRED":
      return "That code has expired. Send a new one.";
    case "TOO_MANY_ATTEMPTS":
      return "Too many wrong tries for this code. Send a new one.";
    default:
      return error.message || "Something went wrong. Try again.";
  }
}

export function SignInForm({ next, googleEnabled }: { next: string; googleEnabled: boolean }) {
  const [step, setStep] = useState<Step>({ kind: "email" });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  async function sendCode(email: string) {
    setBusy(true);
    setError(undefined);
    const result = await requestSignInCode(email);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setStep({ kind: "code", email });
    setResendIn(RESEND_AFTER_SECONDS);
    requestAnimationFrame(() => codeRef.current?.focus());
  }

  async function onEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "")
      .trim()
      .toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter a full email address.");
    await sendCode(email);
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step.kind !== "code") return;
    const otp = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\D/g, "");
    if (otp.length !== 6) return setError("The code has 6 digits.");
    setBusy(true);
    setError(undefined);
    const { error } = await authClient.signIn.emailOtp({ email: step.email, otp });
    if (error) {
      setBusy(false);
      return setError(messageFor(error));
    }
    // Full navigation: the new session cookie is sent with the first request.
    window.location.assign(next);
  }

  async function onGoogle() {
    setBusy(true);
    const { error } = await authClient.signIn.social({ provider: "google", callbackURL: next });
    if (error) {
      setBusy(false);
      setError(messageFor(error));
    }
  }

  if (step.kind === "code") {
    return (
      <form onSubmit={onCode} className="mt-6 space-y-4" noValidate>
        <p className="text-[15px]">
          We sent a 6-digit code to <strong className="font-semibold">{step.email}</strong>. It
          works for 5 minutes. Not there? Check spam.
        </p>
        <Input
          ref={codeRef}
          label="Code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          pattern="[0-9]*"
          placeholder="123456"
          className="[&_input]:font-mono [&_input]:tracking-[0.3em]"
          {...(error ? { error } : {})}
        />
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Sign in
        </Button>
        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            className="min-h-11 font-medium text-primary underline-offset-4 hover:underline"
            onClick={() => {
              setStep({ kind: "email" });
              setError(undefined);
            }}
          >
            Use another email
          </button>
          <button
            type="button"
            className="min-h-11 font-medium text-primary underline-offset-4 hover:underline disabled:text-muted disabled:no-underline"
            disabled={resendIn > 0 || busy}
            onClick={() => sendCode(step.email)}
          >
            {resendIn > 0 ? `Resend in ${resendIn}s` : "Send a new code"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="mt-6 space-y-5">
      {googleEnabled && (
        <>
          <Button
            variant="secondary"
            size="lg"
            className="w-full"
            onClick={onGoogle}
            disabled={busy}
          >
            Continue with Google
          </Button>
          <div className="flex items-center gap-3 text-sm text-muted" aria-hidden>
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}
      <form onSubmit={onEmail} className="space-y-4" noValidate>
        <Input
          label="Email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          {...(error ? { error } : {})}
        />
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Email me a code
        </Button>
      </form>
    </div>
  );
}
