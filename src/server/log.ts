import { reportServerError } from "@/monitoring/server";
import { maskText } from "@/monitoring/scrub";

/**
 * Structured server logs (ADR 0014): one JSON object per line, so Vercel's
 * log search can filter by event, level or release.
 *
 * Rule: fields are ids, counts, statuses and durations, never names,
 * emails, descriptions or amounts. Error messages are masked the same way
 * as Sentry reports, in case one quotes an input.
 *
 * `log.error` also reports to Sentry (when configured) and waits for it to
 * leave, so call it with await in request code.
 */

type Level = "info" | "warn" | "error";
type Fields = Record<string, string | number | boolean | null | undefined>;

export type LogLine = {
  level: Level;
  event: string;
  time: string;
  release: string;
  error?: { name: string; message: string; stack?: string };
} & Fields;

function describe(error: unknown): NonNullable<LogLine["error"]> {
  if (error instanceof Error) {
    const described: NonNullable<LogLine["error"]> = {
      name: error.name,
      message: maskText(error.message),
    };
    // The stack starts with the message again: mask that copy too.
    if (error.stack) described.stack = error.stack.replace(error.message, described.message);
    return described;
  }
  return { name: "NonError", message: maskText(String(error)) };
}

/** Builds the line. Exported for tests. */
export function logLine(
  level: Level,
  event: string,
  fields: Fields = {},
  error?: unknown,
): LogLine {
  const line: LogLine = {
    ...fields,
    level,
    event,
    time: new Date().toISOString(),
    release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local",
  };
  if (error !== undefined) line.error = describe(error);
  return line;
}

function write(line: LogLine) {
  const text = JSON.stringify(line);
  if (line.level === "error") console.error(text);
  else if (line.level === "warn") console.warn(text);
  // The logger is the one place info lines are written.
  // eslint-disable-next-line no-console
  else console.info(text);
}

export const log = {
  info(event: string, fields?: Fields) {
    write(logLine("info", event, fields));
  },
  warn(event: string, fields?: Fields, error?: unknown) {
    write(logLine("warn", event, fields, error));
  },
  async error(event: string, error: unknown, fields?: Fields) {
    write(logLine("error", event, fields, error));
    const tags = Object.fromEntries(
      Object.entries(fields ?? {})
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => [k, String(v)]),
    );
    await reportServerError(error, { where: event, tags });
  },
};
