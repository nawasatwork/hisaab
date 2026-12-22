# Setup: local development and free deployment

Everything here uses free tiers only (see ADRs 0002–0004).

## Local development

Needs Node ≥ 24.15, pnpm, and Docker.

```bash
pnpm install
cp .env.example .env.local        # then set APP_DB_PASSWORD (16+ chars)
docker compose up -d --wait       # Postgres 17 on localhost:54329
pnpm db:migrate                   # create the schema (as owner)
pnpm db:provision-app             # let hisaab_app log in
pnpm dev                          # http://localhost:3000, health at /api/health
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
   APP_DB_PASSWORD="<same as step 4>" \
   sh -c "pnpm db:migrate && pnpm db:provision-app"
   ```

   Do this **before** the first preview: Neon branches copy roles from their parent, so previews inherit a working `hisaab_app` login.

8. Deploy. Every build runs `pnpm db:migrate && pnpm build` (see `vercel.json`). Check `https://<project>.vercel.app/api/health` returns `"status":"ok"`.
9. Neon Free allows **10 branches per project**. Check that preview branches are deleted when PRs close. If not, delete them in the Neon console.

### 2. Cloudflare (real-time worker)

1. Create a free Cloudflare account.
2. **My Profile → API Tokens → Create Token →** the "Edit Cloudflare Workers" template. Copy your **Account ID** from the dashboard.
3. Add both as GitHub repository secrets:

   ```bash
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

4. **Actions → Deploy realtime worker → Run workflow.** Then check `https://hisaab-realtime.<your-subdomain>.workers.dev/health`.

### Secrets summary

| Secret                                          | Where                     | Needed from |
| ----------------------------------------------- | ------------------------- | ----------- |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED`         | Vercel (injected by Neon) | M0          |
| `APP_DB_PASSWORD`                               | Vercel env                | M0          |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub secrets            | M0          |
| Google OAuth client id/secret                   | Vercel env                | M2          |
| Gmail address + app password                    | Vercel env                | M2          |
