// The secret shared with the app (ADR 0011). Set with `wrangler secret put
// REALTIME_SECRET` in production, and with `--var` for local runs and CI.
// Declared here because `wrangler types` only sees secrets in a .dev.vars file.
interface Env {
  REALTIME_SECRET?: string;
}
