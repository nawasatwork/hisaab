# Notes on the installed Next.js version

Installed: **Next 16.5.3**, React 19.3, Tailwind 4.3, TypeScript 5.9. Read from `node_modules/next/dist/docs/` before writing Next code (see AGENTS.md).

Things that differ from older Next and affect us:

- **`next lint` is gone.** We run the ESLint CLI directly (`pnpm lint`), and `next build` no longer lints.
- **`middleware.ts` is now `proxy.ts`**, with a `proxy` export, and it runs on Node only. Relevant for M2 auth and M8 security headers.
- **Cache Components are on** (`cacheComponents: true`, with `partialPrefetching: true` as the docs require). Data access is dynamic by default and cached only with `"use cache"`. A `GET` route handler is **prerendered at build time** unless it touches request data, so `/api/health` calls `await connection()` to force request-time execution. The `dynamic` and `runtime` segment exports are not supported in this mode.
- **Previous routes stay mounted but hidden** (React `<Activity>`) after client navigation. E2E locators must be visibility-aware (`getByRole` already is).
- **Async request APIs only:** `params`, `searchParams`, `cookies()` and `headers()` must be awaited. Use the generated `PageProps<'/path'>`, `LayoutProps` and `RouteContext` helpers (`next typegen`, which `pnpm typecheck` runs).
- **Turbopack** is the default bundler for dev and build.
- **`next build` no longer prints First Load JS sizes.** Bundle budgets must be measured with Lighthouse or a dedicated tool (M7).
- **`revalidateTag` needs a cacheLife profile.** `updateTag` and `refresh` are new server-action APIs.
- **View transitions work without a flag:** a possible tool for M1 shared-element transitions, to compare with Motion's layout animations.
- **`useOffline` / offline-support guide** exists in this version's docs. Read it before M7.
