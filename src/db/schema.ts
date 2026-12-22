/**
 * Drizzle table definitions. Empty in M0: the first product tables (users,
 * groups, memberships) arrive in M2 together with their RLS policies.
 *
 * Rule: schema changes only ever reach a database through a versioned
 * migration in /drizzle. Never `drizzle-kit push`.
 */
export {};
