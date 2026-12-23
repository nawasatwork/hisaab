-- 0003_auth_rate_limit_grant: let Better Auth (hisaab_auth) use the shared
-- rate-limit counter for per-email limits on sign-in codes. Better Auth's own
-- limiter keys by IP only, and many mobile users share an IP (carrier NAT),
-- so per-IP limits must stay loose; per-email limits do the real protecting.
-- Exactly one function: hisaab_auth still sees nothing else in schema app.
GRANT USAGE ON SCHEMA app TO hisaab_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.hit_rate_limit(text, int, int) TO hisaab_auth;
