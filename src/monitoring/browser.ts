import {
  BrowserClient,
  Scope,
  dedupeIntegration,
  defaultStackParser,
  linkedErrorsIntegration,
  makeFetchTransport,
} from "@sentry/browser";
import { scrubEvent } from "./scrub";

/**
 * Loaded only when there's an error to send (src/monitoring/client.ts).
 *
 * The DSN here is a placeholder: reports go to this site's tunnel, which
 * sends them on to the real project (src/monitoring/tunnel.ts). No browser
 * integrations: no breadcrumbs of clicks or console output, no session
 * tracking, no replays.
 */

const PLACEHOLDER_DSN = "https://public@hisaab.invalid/0";

let client: BrowserClient | undefined;

function getClient(): BrowserClient {
  client ??= new BrowserClient({
    dsn: PLACEHOLDER_DSN,
    tunnel: "/api/monitoring",
    release: process.env.NEXT_PUBLIC_RELEASE ?? "local",
    environment: process.env.NEXT_PUBLIC_DEPLOY_ENV ?? "local",
    sendClientReports: false,
    integrations: [dedupeIntegration(), linkedErrorsIntegration()],
    transport: makeFetchTransport,
    stackParser: defaultStackParser,
    beforeSend: (event) => scrubEvent(event),
  });
  client.init();
  return client;
}

export async function sendBrowserError(error: unknown, where: string): Promise<void> {
  const c = getClient();
  const scope = new Scope();
  scope.setTag("where", where);
  scope.setTag("runtime", "browser");
  c.captureException(error, undefined, scope);
  await c.flush(5000);
}
