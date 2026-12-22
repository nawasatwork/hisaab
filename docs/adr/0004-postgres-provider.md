# ADR 0004: Postgres on Neon (free plan)

- Status: Accepted (chosen by tech lead as part of the stack choice, 2026-12-22)
- Date: 2026-12-22

## Context

- Strictly free.
- We need real Postgres features: row-level security, triggers, CHECK constraints, custom roles.
- Preview deployments should not share a database with production.
- M8 requires a real restore drill.

## Options

|     | Option                                    | For                                                                                                                      | Against                                                                                                       |
| --- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| A   | **Neon Free**                             | Free, no card. Branching gives a DB per preview. Scale-to-zero. Point-in-time restore. Plain Postgres with custom roles. | Compute cold start after idling. Free storage cap.                                                            |
| B   | Supabase Free (database only)             | Solid Postgres.                                                                                                          | Projects pause after inactivity. Pulls us towards the rest of Supabase.                                       |
| C   | Postgres on the same free host as the app | Lowest latency.                                                                                                          | Our chosen host (Vercel) has no free Postgres of its own besides marketplace providers, which is Neon anyway. |

## Decision

**Neon Free**, in the same region as the Vercel functions (see ADR 0002 on region choice).

Connection rules:

- **The app** connects as `hisaab_app` through Neon's **pooled** endpoint. RLS context is set per transaction with `set_config('app.user_id', $1, true)`. Because that setting is transaction-local, it is safe with transaction-mode pooling, where consecutive transactions may use different server connections.
- **Migrations** connect as the owner through the **direct** endpoint.
- **`hisaab_app` is created with SQL** in migration 0000, not through the Neon console. Roles created through the console join `neon_superuser`, a group role with BYPASSRLS, which would silently disable every policy. The integration test `app-role.test.ts` checks every inherited role for BYPASSRLS and superuser, so this can't regress unnoticed.

## Consequences

**Free limits** (checked 2026-12-22): 1 GB storage per project, 100 CU-hours of compute per project per month, 10 branches per project, compute scales to zero after 5 minutes idle, 5 GB public egress a month.

- **Storage:** an expense event is a few hundred bytes, so 1 GB is far beyond what a few real groups will produce.
- **Branches:** 10 per project means preview branches must be deleted when PRs close. The Neon–Vercel integration does this, and M0 setup verifies it.
- **Cold start:** the first query after idling waits for compute to start. M7 measures it rather than guessing.
- **Backups:** the free plan has only a short point-in-time restore window. The M8 restore drill will also cover a `pg_dump` to an artifact, so we don't depend on the provider alone.

## Sources

- [Neon free plan limits and quotas](https://neon.com/faqs/free-plan-limits-and-quotas)
- [Neon plans](https://neon.com/docs/introduction/plans)
- [Neon: manage roles](https://neon.com/docs/manage/roles) (console/API-created roles join `neon_superuser`; SQL-created roles don't) and [database access](https://neon.com/docs/manage/database-access)
- [Neon changelog, 2023-08-15](https://neon.com/docs/changelog/2023-08-15) (BYPASSRLS added to `neon_superuser`)
