-- Rate-limit keys, hashed: EXPAND (ADR 0014; docs/runbooks/expand-contract.md).
--
-- Why: internal.rate_limits keys counters by text like "otp:email:<address>"
-- and "invite:redeem-ip:<ip>", so email addresses and IP addresses sit in
-- the database in plain text for up to a day. From now on the app hashes
-- the key (SHA-256) before it leaves the app, and the database stores only
-- the hash.
--
-- Why in steps: Vercel runs migrations during the build, while the previous
-- deployment is still serving traffic. That deployment calls
-- app.hit_rate_limit(text, ...) until the new one is promoted, so it must
-- keep working, and its counts must still count.
--
--   EXPAND   (this migration)  new table and function; the old function
--            stays, and a trigger copies each of its writes into the new
--            table, so both versions share one count during the rollout.
--            Existing windows are copied over now (backfill), so a deploy
--            never hands anyone a fresh limit.
--   SWITCH   (same release)    the app calls app.hit_rate_limit_hashed.
--   CONTRACT (next release, 0014) drop the old function, trigger and
--            table, once no deployment calls them.

CREATE TABLE internal.rate_limit_hits (
  key_hash bytea PRIMARY KEY CHECK (octet_length(key_hash) = 32),
  window_start timestamptz NOT NULL,
  count integer NOT NULL
);
--> statement-breakpoint

-- Same fixed window as app.hit_rate_limit (0002), keyed by the hash.
CREATE FUNCTION app.hit_rate_limit_hashed(p_key_hash bytea, p_window_seconds int, p_max int)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  hits int;
BEGIN
  IF octet_length(p_key_hash) IS DISTINCT FROM 32 THEN
    RAISE EXCEPTION 'a rate-limit key is a SHA-256 hash' USING ERRCODE = 'HA422';
  END IF;
  INSERT INTO internal.rate_limit_hits AS r (key_hash, window_start, count)
  VALUES (p_key_hash, now(), 1)
  ON CONFLICT (key_hash) DO UPDATE SET
    count = CASE WHEN r.window_start <= now() - make_interval(secs => p_window_seconds)
                 THEN 1 ELSE r.count + 1 END,
    window_start = CASE WHEN r.window_start <= now() - make_interval(secs => p_window_seconds)
                        THEN now() ELSE r.window_start END
  RETURNING count INTO hits;

  IF random() < 0.01 THEN
    DELETE FROM internal.rate_limit_hits WHERE window_start < now() - interval '1 day';
  END IF;

  RETURN hits <= p_max;
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.hit_rate_limit_hashed(bytea, int, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.hit_rate_limit_hashed(bytea, int, int) TO hisaab_app;
--> statement-breakpoint

-- Dual write: while the previous release still calls the old function, its
-- counts land in the new table too. Removed in 0014.
CREATE FUNCTION internal.mirror_rate_limit() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO internal.rate_limit_hits AS r (key_hash, window_start, count)
  VALUES (sha256(convert_to(NEW.key, 'UTF8')), NEW.window_start, NEW.count)
  ON CONFLICT (key_hash) DO UPDATE SET
    window_start = EXCLUDED.window_start,
    count = EXCLUDED.count;
  RETURN NULL;
END
$$;
--> statement-breakpoint

CREATE TRIGGER rate_limits_mirror
  AFTER INSERT OR UPDATE ON internal.rate_limits
  FOR EACH ROW EXECUTE FUNCTION internal.mirror_rate_limit();
--> statement-breakpoint

-- Backfill: windows already open keep counting under their hash.
INSERT INTO internal.rate_limit_hits (key_hash, window_start, count)
SELECT sha256(convert_to(key, 'UTF8')), window_start, count FROM internal.rate_limits
ON CONFLICT (key_hash) DO NOTHING;
--> statement-breakpoint

-- Account deletion (0012) forgets the sign-in counter under both names.
CREATE OR REPLACE FUNCTION app.delete_my_account() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  uid uuid := app.require_user();
  my_email text;
  g record;
BEGIN
  SELECT u.email INTO my_email FROM auth."user" u WHERE u.id = uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account not found' USING ERRCODE = 'HA404';
  END IF;

  FOR g IN
    SELECT m.group_id FROM public.group_members m
    WHERE m.user_id = uid AND m.left_at IS NULL AND m.role = 'admin'
      AND NOT EXISTS (
        SELECT 1 FROM public.group_members o
        WHERE o.group_id = m.group_id AND o.id <> m.id AND o.left_at IS NULL
          AND o.user_id IS NOT NULL AND o.role = 'admin'
      )
  LOOP
    UPDATE public.group_members SET role = 'admin'
    WHERE id = (
      SELECT o.id FROM public.group_members o
      WHERE o.group_id = g.group_id AND o.user_id IS NOT NULL AND o.user_id <> uid
        AND o.left_at IS NULL
      ORDER BY o.joined_at, o.id
      LIMIT 1
    );
  END LOOP;

  UPDATE public.invites i SET revoked_at = now()
  FROM public.group_members m
  WHERE i.created_by_member_id = m.id AND m.user_id = uid AND i.revoked_at IS NULL;

  UPDATE public.group_members
  SET display_name = 'Former member', role = 'member', user_id = NULL,
      left_at = coalesce(left_at, now())
  WHERE user_id = uid;

  DELETE FROM internal.rate_limits WHERE key = 'otp:email:' || my_email;
  DELETE FROM internal.rate_limit_hits
  WHERE key_hash = sha256(convert_to('otp:email:' || my_email, 'UTF8'));
  DELETE FROM auth.verification WHERE position(my_email IN identifier) > 0;
  DELETE FROM auth."user" WHERE id = uid;
END
$$;
