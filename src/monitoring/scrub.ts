import type { ErrorEvent } from "@sentry/core";

/**
 * What an error report may carry to Sentry (ADR 0014, docs/security.md).
 *
 * Reports are for fixing bugs, so they keep the error, where it happened
 * and which release. They never carry who it was or what they wrote: no
 * user, cookies, headers, request bodies, query strings or form contents,
 * and email addresses and long digit runs (amounts, phone numbers) are
 * masked in any text that's left.
 *
 * Shared by the server reporter and the browser reporter, and the
 * monitoring tunnel applies it again to whatever a browser sends.
 */

const EMAIL = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi;
const DIGITS = /\d{5,}/g;

/**
 * Drizzle's "Failed query" errors end with the query's parameters, which
 * are whatever someone typed (descriptions, names, emails). Never keep them.
 */
const QUERY_PARAMS = /\nparams:[\s\S]*$/;

export function maskText(text: string): string {
  return text
    .replace(QUERY_PARAMS, "\nparams: [removed]")
    .replace(EMAIL, "[email]")
    .replace(DIGITS, "[number]");
}

/** A URL without its query string or fragment (invite tokens, `next=`, search). */
export function stripUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const out: ErrorEvent = { ...event };
  delete out.user;
  delete out.extra;
  if (out.contexts) {
    out.contexts = { ...out.contexts };
    delete out.contexts.user;
  }
  if (out.message !== undefined) out.message = maskText(out.message);

  const url = event.request?.url;
  if (url) out.request = { url: stripUrl(url) };
  else delete out.request;

  // Breadcrumbs can hold clicked text and logged values: keep only where
  // the person went, without query strings.
  if (event.breadcrumbs) {
    out.breadcrumbs = event.breadcrumbs
      .filter((b) => b.category === "navigation")
      .map((b) => {
        const crumb = { ...b };
        delete crumb.message;
        const data: Record<string, string> = {};
        if (typeof b.data?.from === "string") data.from = stripUrl(b.data.from);
        if (typeof b.data?.to === "string") data.to = stripUrl(b.data.to);
        crumb.data = data;
        return crumb;
      });
  }

  if (event.exception?.values) {
    out.exception = {
      values: event.exception.values.map((v) => {
        const value = { ...v };
        if (value.value !== undefined) value.value = maskText(value.value);
        if (v.stacktrace?.frames) {
          // Local variables are never sent.
          value.stacktrace = {
            ...v.stacktrace,
            frames: v.stacktrace.frames.map((f) => {
              const frame = { ...f };
              delete frame.vars;
              return frame;
            }),
          };
        }
        return value;
      }),
    };
  }
  return out;
}
