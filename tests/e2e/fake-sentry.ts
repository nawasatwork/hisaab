import { createServer } from "node:http";
import { FAKE_SENTRY_URL } from "./monitoring-env";

/**
 * A stand-in for Sentry's ingest endpoint, for the e2e tests: it keeps every
 * envelope the app sends, and hands them back at GET /received.
 * Started by playwright.config.ts; the app is given a DSN pointing here.
 */

const FAKE_SENTRY_PORT = Number(new URL(FAKE_SENTRY_URL).port);

const received: string[] = [];

createServer((req, res) => {
  if (req.method === "POST" && /^\/api\/\d+\/envelope\//.test(req.url ?? "")) {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (body += chunk));
    req.on("end", () => {
      received.push(body);
      res.writeHead(200).end("{}");
    });
    return;
  }
  if (req.method === "GET" && req.url === "/received") {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(received));
    return;
  }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  res.writeHead(404).end();
}).listen(FAKE_SENTRY_PORT, "127.0.0.1");
