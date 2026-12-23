import "server-only";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import nodemailer, { type Transporter } from "nodemailer";
import { serverEnv } from "@/env";

/**
 * Sign-in codes go out through a dedicated Gmail account over SMTP (ADR 0003):
 * free and domain-free. In tests and local runs, EMAIL_TRANSPORT=file appends
 * each message to a JSON-lines file instead, which E2E tests read.
 */

export type OutgoingEmail = { to: string; subject: string; text: string; html: string };

let smtp: Transporter | undefined;

function getSmtp(): Transporter {
  const env = serverEnv();
  smtp ??= nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD },
  });
  return smtp;
}

export async function sendEmail(message: OutgoingEmail): Promise<void> {
  const env = serverEnv();
  if (env.EMAIL_TRANSPORT === "file") {
    const file = path.resolve(env.EMAIL_FILE_PATH);
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, JSON.stringify({ ...message, at: new Date().toISOString() }) + "\n");
    return;
  }
  await getSmtp().sendMail({ from: `Hisaab <${env.GMAIL_USER}>`, ...message });
}

/**
 * The code is in the subject so it shows in the notification without opening
 * the email. No links: links in email are what phishing looks like, and the
 * code works in whichever browser the person started in.
 */
export function signInCodeEmail(to: string, code: string): OutgoingEmail {
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    to,
    subject: `${code} is your Hisaab code`,
    text: [
      `Your Hisaab sign-in code is ${spaced}.`,
      "",
      "It works for 5 minutes. If you didn't ask for it, you can ignore this email.",
    ].join("\n"),
    html: `<div style="font-family:system-ui,sans-serif;font-size:16px;color:#14201c">
<p>Your Hisaab sign-in code:</p>
<p style="font-size:32px;font-weight:600;letter-spacing:6px;font-family:ui-monospace,monospace">${spaced}</p>
<p style="color:#5b6b65">It works for 5 minutes. If you didn't ask for it, you can ignore this email.</p>
</div>`,
  };
}
