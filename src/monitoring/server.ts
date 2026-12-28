import {
  Client,
  Scope,
  UNKNOWN_FUNCTION,
  createStackParser,
  createTransport,
  dedupeIntegration,
  eventFromMessage,
  eventFromUnknownInput,
  linkedErrorsIntegration,
  type ClientOptions,
  type Event,
  type EventHint,
  type ParameterizedString,
  type SeverityLevel,
  type StackLineParser,
  type Transport,
} from "@sentry/core";
import { scrubEvent } from "./scrub";

/**
 * Server errors to Sentry (ADR 0014), with Sentry's core library only.
 * `@sentry/nextjs` brings OpenTelemetry and a build plugin, which would
 * add to every cold start on the free tier; errors are all we send.
 *
 * Off unless SENTRY_DSN is set. Every report goes through scrubEvent.
 */

/** One V8 stack line: "    at fn (/path/file.js:10:5)" or "    at /path/file.js:10:5". */
const v8Line: StackLineParser = [
  50,
  (line) => {
    const m = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) return undefined;
    const filename = m[2]!;
    return {
      function: m[1] ?? UNKNOWN_FUNCTION,
      filename,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !filename.includes("node_modules") && !filename.startsWith("node:"),
    };
  },
];
export const stackParser = createStackParser(v8Line);

class ServerClient extends Client<ClientOptions> {
  constructor(options: ClientOptions) {
    super(options);
  }
  eventFromException(exception: unknown, hint?: EventHint): PromiseLike<Event> {
    return Promise.resolve(eventFromUnknownInput(this, stackParser, exception, hint));
  }
  eventFromMessage(
    message: ParameterizedString,
    level: SeverityLevel = "info",
    hint?: EventHint,
  ): PromiseLike<Event> {
    return Promise.resolve(eventFromMessage(stackParser, message, level, hint));
  }
}

function fetchTransport(
  options: Parameters<typeof createTransport>[0] & { url: string },
): Transport {
  return createTransport(options, async (request) => {
    const res = await fetch(options.url, { method: "POST", body: request.body as BodyInit });
    return {
      statusCode: res.status,
      headers: {
        "x-sentry-rate-limits": res.headers.get("x-sentry-rate-limits"),
        "retry-after": res.headers.get("retry-after"),
      },
    };
  });
}

let client: ServerClient | null | undefined;

function getClient(env: NodeJS.ProcessEnv = process.env): ServerClient | null {
  if (client !== undefined) return client;
  const dsn = env.SENTRY_DSN;
  if (!dsn) return (client = null);
  try {
    client = new ServerClient({
      dsn,
      release: env.VERCEL_GIT_COMMIT_SHA ?? "local",
      environment: env.VERCEL_ENV ?? "local",
      integrations: [dedupeIntegration(), linkedErrorsIntegration()],
      transport: fetchTransport as ClientOptions["transport"],
      stackParser,
      beforeSend: (event) => scrubEvent(event),
    });
    client.init();
  } catch {
    // A malformed DSN must never take the app down with it.
    client = null;
  }
  return client;
}

export type ErrorContext = {
  /** Where it happened, e.g. "render /groups/[groupId]" or "sign-in.send-code". */
  where: string;
  tags?: Record<string, string>;
};

/**
 * Sends an error, and waits (up to 2 s) until it has left: on Vercel the
 * function may be frozen as soon as the response is done.
 */
export async function reportServerError(error: unknown, context: ErrorContext): Promise<void> {
  const c = getClient();
  if (!c) return;
  const scope = new Scope();
  scope.setTag("where", context.where);
  for (const [k, v] of Object.entries(context.tags ?? {})) scope.setTag(k, v);
  c.captureException(error, undefined, scope);
  await c.flush(2000);
}

/** For tests: forget the client, so the next report reads the environment again. */
export function resetServerMonitoring() {
  client = undefined;
}
