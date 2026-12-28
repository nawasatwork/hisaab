# Runbook: error alert drill

M8 "done when": an error alert fires end to end. Two halves:

1. **In CI, every pull request:** `tests/e2e/monitoring.spec.ts` throws a real error on the server and in the browser and checks that each one arrives, scrubbed, at a stand-in for Sentry's ingest endpoint. That proves everything up to Sentry's door.
2. **In production, by hand (this drill):** a real error reaches Sentry, and Sentry's alert email arrives. That proves the rest.

## Set up once

- Sentry (free Developer plan): a project for Hisaab. Its DSN goes into Vercel as `SENTRY_DSN` (Production and Preview).
- Sentry → Alerts → create an issue alert: "A new issue is created" → send an email to you. (Sentry's default alert for a new project does the same.)
- Vercel: `ERROR_DRILL_TOKEN`, 32+ random characters (Production only). Without it the drill endpoint answers 404.

## Run it

```sh
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -H "x-drill-token: $ERROR_DRILL_TOKEN" \
  "https://hisaab-cyan-zeta.vercel.app/api/monitoring/drill?id=drill-$(date +%Y%m%d)"
```

Expect `500`. Then check, with times:

1. Sentry → Issues: "DrillError: Error alert drill drill-YYYYMMDD", tagged `where: route /api/monitoring/drill`, the release, environment `production`. No cookies, no user.
2. The alert email arrives.
3. Vercel → Logs: one JSON line with `"event":"route /api/monitoring/drill"`.

Resolve the issue in Sentry afterwards.

## Drill log

| Date      | Request → issue in Sentry | Request → alert email | Notes |
| --------- | ------------------------- | --------------------- | ----- |
| _pending_ |                           |                       |       |
