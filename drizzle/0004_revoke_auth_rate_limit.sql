-- 0004_revoke_auth_rate_limit: undo 0003. Code requests are now limited by the
-- app's requestSignInCode action (as hisaab_app), so hisaab_auth goes back to
-- touching nothing outside schema auth. Least privilege, restored.
REVOKE EXECUTE ON FUNCTION app.hit_rate_limit(text, int, int) FROM hisaab_auth;
--> statement-breakpoint
REVOKE USAGE ON SCHEMA app FROM hisaab_auth;
