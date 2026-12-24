# Setup: local development and free deployment

Everything here uses free tiers only (see ADRs 0002–0004).

## Local development

Needs Node ≥ 24.15, pnpm, and Docker.

```bash
pnpm install
cp .env.example .env.local        # then set the passwords and BETTER_AUTH_SECRET
docker compose up -d --wait       # Postgres 17 on localhost:54329
pnpm db:migrate                   # create the schema (as owner)
pnpm db:provision                 # let hisaab_app and hisaab_auth log in
pnpm dev                          # http://localhost:3000, health at /api/health
```

Sign-in codes: with `EMAIL_TRANSPORT=file` (the default in `.env.example`), codes are written to `.mail/outbox.jsonl` instead of being emailed. Open that file to sign in locally.

```bash

```

Tests:

```bash
pnpm test               # unit
pnpm test:integration   # real Postgres via Testcontainers (Docker must be running)
pnpm build && pnpm test:e2e
```

Port 54329 is deliberate: 5432 is often taken by a native Postgres install.

## Region

Choose **Singapore** for both Vercel functions (`sin1`) and Neon (`aws-ap-southeast-1`).

Measured on 2026-12-22 from the development machine's connection, as the median of 7 TCP connects to AWS regional endpoints:

| Region                     | Median connect time |
| -------------------------- | ------------------- |
| Singapore (ap-southeast-1) | ~123 ms             |
| Mumbai (ap-south-1)        | ~141 ms             |
| Frankfurt (eu-central-1)   | ~157 ms             |

Limits of this measurement: one network, one evening, connect time only. Worth repeating from a mobile 3G connection before launch (M7). What matters most is that the function and the database are in the **same** region.

## Deploying (one-time setup by the account owner)

### 1. Vercel + Neon

1. Sign in at vercel.com with GitHub, on the **Hobby** (free) plan.
2. **Add New → Project →** import `nawasatwork/hisaab`. Framework: Next.js. **Don't deploy yet.**
3. In the project, open **Storage → Neon** (Marketplace, free plan). Create a database in **AWS Singapore (ap-southeast-1)**. Connect it to **Production and Preview**, enable **database branches for preview deployments**, and leave the **environment variable prefix empty** (a prefix renames `DATABASE_URL`, and the build then fails with "Set MIGRATION_DATABASE_URL, DATABASE_URL_UNPOOLED or DATABASE_URL").
   - This injects `DATABASE_URL` (pooled, owner credentials), `DATABASE_URL_UNPOOLED` and others. The app only takes the host from `DATABASE_URL` and always connects as `hisaab_app`.
4. **Settings → Environment Variables:** add `APP_DB_PASSWORD` for Production and Preview. Use a random 32-character string, for example from `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`.
5. **Region:** pinned to Singapore (`sin1`) in `vercel.json`. The dashboard setting alone didn't take effect for us. To check, look at the `X-Vercel-Id` response header: the middle part (e.g. `bom1::sin1::…`) is where the function ran.
6. **Settings → General → Node.js version:** 24.x.
7. **Provision the production database once**, from your machine. Use the Neon **direct** owner connection string from the Neon console and the same password as step 4:

   ```bash
   MIGRATION_DATABASE_URL="postgresql://neondb_owner:...@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require" \
   APP_DB_PASSWORD="<same as step 4>" AUTH_DB_PASSWORD="<same as step 4>" \
   sh -c "pnpm db:migrate && pnpm db:provision"
   ```

   Since M2 this also runs automatically in every build (`pnpm db:provision` in `vercel.json`), so previews and password changes need no manual step.

8. Deploy. Every build runs `pnpm db:migrate && pnpm db:provision && pnpm build` (see `vercel.json`). Check `https://<project>.vercel.app/api/health` returns `"status":"ok"`.
9. Neon Free allows **10 branches per project**. Check that preview branches are deleted when PRs close. If not, delete them in the Neon console.

### 2. Sign-in (M2)

All free. Do these once, then add the values in **Vercel → Settings → Environment Variables** (Production and Preview) unless noted. Never paste them into chat or commit them.

**a. Secrets you generate**

| Variable             | Value                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `AUTH_DB_PASSWORD`   | random, e.g. `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`            |
| `BETTER_AUTH_SECRET` | random, 32+ characters: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |

**b. Gmail for sign-in codes** (ADR 0003)

1. Create a **new, dedicated** Gmail account for sending codes (not your personal one).
2. In that account: **Google Account → Security → 2-Step Verification**: turn it on (app passwords need it).
3. **Google Account → Security → App passwords** (or search "App passwords"): create one named "Hisaab". Copy the 16-character password.
4. Set `GMAIL_USER` (the full address) and `GMAIL_APP_PASSWORD` (the app password, spaces removed). Leave `EMAIL_TRANSPORT` unset (defaults to `smtp`).

Limits: a personal Gmail account sends roughly 500 emails a day. If it hits the cap, sign-in by code shows an error until the next day; Google sign-in still works.

**c. Google sign-in** (optional but recommended)

1. Open **console.cloud.google.com**, create a project "Hisaab" (no billing account needed).
2. **APIs & Services → OAuth consent screen**: User type **External**, app name "Hisaab", your email as support and developer contact. Scopes: leave the defaults (email, profile, openid: no verification needed). Publish the app (status "In production") so anyone can sign in.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**: type **Web application**.
   - Authorised JavaScript origins: `https://hisaab-cyan-zeta.vercel.app` and `http://localhost:3000`
   - Authorised redirect URIs: `https://hisaab-cyan-zeta.vercel.app/api/auth/callback/google` and `http://localhost:3000/api/auth/callback/google`
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for **Production** only. Preview URLs change per branch and can't be registered with Google, so previews offer email codes only (ADR 0007).

After adding variables, redeploy (Deployments → ⋯ → Redeploy) so the build provisions `hisaab_auth` and the app sees the new values.

### 3. Cloudflare (real-time worker)

1. Create a free Cloudflare account.
2. **My Profile → API Tokens → Create Token →** the "Edit Cloudflare Workers" template. Copy your **Account ID** from the dashboard.
3. Add both as GitHub repository secrets:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

4. **Actions → Deploy realtime worker → Run workflow.** Then check `https://hisaab-realtime.<your-subdomain>.workers.dev/health`.
5. **Live updates (M5).** Generate one secret and put the same value in two places:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   gh secret set REALTIME_SECRET          # paste it; the deploy workflow sets it on the worker
   ```

   In Vercel, add `REALTIME_SECRET` (the same value) and `REALTIME_URL` (`https://hisaab-realtime.<your-subdomain>.workers.dev`) for Production and Preview, then redeploy. Without both, live updates stay off and the app still works. To check: `https://<your-app>/api/health?check=realtime` should say `"realtime":"ok"`. `secret-mismatch` means the two copies of the secret differ; `unreachable` means `REALTIME_URL` is wrong.

### Secrets summary

| Secret                                          | Where                     | Needed from |
| ----------------------------------------------- | ------------------------- | ----------- |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED`         | Vercel (injected by Neon) | M0          |
| `APP_DB_PASSWORD`                               | Vercel env                | M0          |
| `AUTH_DB_PASSWORD`, `BETTER_AUTH_SECRET`        | Vercel env                | M2          |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub secrets            | M0          |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`      | Vercel env (Production)   | M2          |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD`              | Vercel env                | M2          |
| `REALTIME_SECRET`                               | GitHub secrets and Vercel | M5          |
| `REALTIME_URL` (not secret)                     | Vercel env                | M5          |
