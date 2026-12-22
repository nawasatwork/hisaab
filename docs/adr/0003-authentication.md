# ADR 0003: Authentication: Google sign-in + email OTP via Gmail SMTP

- Status: Accepted (chosen by tech lead, 2026-12-22)
- Date: 2026-12-22

## Context

- **Strictly free**, and **no custom domain**. Transactional email services (Resend, Postmark, SES) need a verified domain to send to arbitrary recipients. Without one, they can only email the account owner.
- Users are mostly on Android in Pakistan. Nearly all have a Google account.
- Links in emails often open inside WhatsApp's or Gmail's in-app browser, not the browser where sign-in started.
- Row-level security (M2) needs the user id inside Postgres. Users and sessions should live in our own database.

## Options

|     | Option                                                                                                               | For                                                                      | Against                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| A   | **Google OAuth as the main path + 6-digit email code as fallback, sent through a dedicated Gmail account over SMTP** | Free. No domain needed. A code works across devices and in-app browsers. | Gmail has daily send caps. Mail from a gmail.com address over SMTP can land in spam.              |
| B   | Google only                                                                                                          | Simplest. Nothing to deliver.                                            | Excludes anyone without a Google account or unwilling to use it.                                  |
| C   | Passkeys + Google                                                                                                    | Modern, phishing-resistant, free.                                        | Support on cheap or shared Android phones is uneven. Risky as the main path.                      |
| —   | Phone/SMS OTP                                                                                                        | Best fit for Pakistan.                                                   | Costs money per message, so excluded by the free constraint. Also a target for SMS-pumping fraud. |
| —   | Magic links                                                                                                          | Familiar.                                                                | Break when opened in an in-app browser that isn't where sign-in started.                          |

## Decision

**Option A.** We use an auth library that keeps users, accounts and sessions **in our own Postgres** (the likely choice is Better Auth; it will be confirmed when M2 starts, with its own dependency justification).

- Google OAuth: free, no domain needed (Vercel's `*.vercel.app` redirect URIs work). The basic email/profile scopes don't need Google's app verification.
- Email OTP: 6-digit code, short expiry, single use, hashed at rest, rate-limited per email and per IP (M2).
- Passkeys: optional add-on considered in M8.

## Consequences

- **Gmail limits:** personal Gmail accounts have a daily sending cap (third-party sources say about 500 a day; Google documents 2,000 for Workspace). Hitting it blocks sending for up to 24 hours. That's ample for a portfolio app with a few groups. Past the cap, the UI says plainly that email sign-in is busy and suggests Google.
- **Deliverability:** codes may land in spam. The sign-in screen says "check spam". A dedicated Gmail account keeps the risk away from anyone's personal address.
- **Secrets:** Google OAuth client id/secret and a Gmail app password (needs 2-Step Verification on the sending account) live in Vercel environment variables, never in git.
- Sessions in our DB mean an RLS policy can join on them, and account deletion (M8) is ours to implement properly.

## Sources

- [Gmail sending limits (Google Workspace)](https://support.google.com/a/answer/166852)
- [Gmail SMTP settings and limits](https://developer.nylas.com/docs/cookbook/email/gmail-smtp-settings/)
