-- 0002_roles_rls_functions: who may do what (ADR 0007, ADR 0008).
--
--   auth.*      Better Auth's tables. Only hisaab_auth may touch them.
--   public.*    Domain tables. hisaab_app may SELECT, filtered by RLS.
--   app.*       Functions hisaab_app may call: identity helpers used by the
--               policies, and checked write functions (SECURITY DEFINER).
--   internal.*  Implementation details no role may touch directly.
--
-- Errors raised for callers use custom SQLSTATEs that src/db/errors.ts maps:
--   HA401 not signed in · HA403 not allowed · HA404 not found or invalid
--   HA409 conflicts with a rule · HA422 invalid input

-- ------------------------------------------------------------------ roles

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hisaab_auth') THEN
    CREATE ROLE hisaab_auth NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;
END
$$;
--> statement-breakpoint

-- New functions are not executable by everyone (Postgres' default is PUBLIC).
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
--> statement-breakpoint

-- ------------------------------------------------------------ auth schema

REVOKE ALL ON SCHEMA auth FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA auth TO hisaab_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO hisaab_auth;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA auth GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hisaab_auth;
--> statement-breakpoint

-- ---------------------------------------------- app and internal schemas

CREATE SCHEMA app;
--> statement-breakpoint
REVOKE ALL ON SCHEMA app FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO hisaab_app;
--> statement-breakpoint
CREATE SCHEMA internal;
--> statement-breakpoint
REVOKE ALL ON SCHEMA internal FROM PUBLIC;
--> statement-breakpoint

-- -------------------------------------------- app role: read-only on M2

-- Migration 0000's default privileges granted SELECT and INSERT. M2 writes
-- go through the functions below, so take INSERT back.
REVOKE INSERT ON public.groups, public.group_members, public.invites FROM hisaab_app;
--> statement-breakpoint

-- ---------------------------------------------------- identity helpers

-- The signed-in user for this transaction, set by withUser() with
-- set_config('app.user_id', id, true). Null outside withUser.
CREATE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

CREATE FUNCTION app.require_user() RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  uid uuid := app.current_user_id();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = 'HA401';
  END IF;
  RETURN uid;
END
$$;
--> statement-breakpoint

-- SECURITY DEFINER so the group_members policy can call it without
-- recursing into its own policy. Reads only; returns a boolean.
CREATE FUNCTION app.is_member(p_group uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members m
    WHERE m.group_id = p_group
      AND m.user_id = app.current_user_id()
      AND m.left_at IS NULL
  )
$$;
--> statement-breakpoint

CREATE FUNCTION app.is_admin(p_group uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members m
    WHERE m.group_id = p_group
      AND m.user_id = app.current_user_id()
      AND m.left_at IS NULL
      AND m.role = 'admin'
  )
$$;
--> statement-breakpoint

-- The caller's active member row in a group, or HA404 if they aren't in it.
-- "Not found" rather than "forbidden": an outsider learns nothing about
-- whether the group exists.
CREATE FUNCTION internal.require_member(p_group uuid) RETURNS public.group_members
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members;
BEGIN
  SELECT * INTO me FROM public.group_members m
  WHERE m.group_id = p_group AND m.user_id = app.require_user() AND m.left_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'group not found' USING ERRCODE = 'HA404';
  END IF;
  RETURN me;
END
$$;
--> statement-breakpoint

CREATE FUNCTION internal.require_admin(p_group uuid) RETURNS public.group_members
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members := internal.require_member(p_group);
BEGIN
  IF me.role <> 'admin' THEN
    RAISE EXCEPTION 'only admins can do that' USING ERRCODE = 'HA403';
  END IF;
  RETURN me;
END
$$;
--> statement-breakpoint

CREATE FUNCTION internal.clean_name(p_name text, p_max int) RETURNS text
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  cleaned text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
BEGIN
  IF char_length(cleaned) NOT BETWEEN 1 AND p_max THEN
    RAISE EXCEPTION 'name must be 1 to % characters', p_max USING ERRCODE = 'HA422';
  END IF;
  RETURN cleaned;
END
$$;
--> statement-breakpoint

-- ------------------------------------------------------------------- RLS

ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY groups_select_members ON public.groups
  FOR SELECT TO hisaab_app USING (app.is_member(id));
--> statement-breakpoint
CREATE POLICY group_members_select_members ON public.group_members
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint
-- Every member may see the group's invites (members can invite too); the
-- token itself is never stored, so there is nothing secret to leak.
CREATE POLICY invites_select_members ON public.invites
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint

-- ------------------------------------------- invariant: keep an admin

-- While any signed-up member remains active, at least one of them is an
-- admin. Enforced here so every write path, present or future, obeys it.
-- The group row is locked first, so two admins leaving at the same moment
-- are serialised and the second one sees the first one's change.
CREATE FUNCTION internal.enforce_group_has_admin() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public.groups g WHERE g.id = NEW.group_id FOR UPDATE;
  IF EXISTS (
       SELECT 1 FROM public.group_members m
       WHERE m.group_id = NEW.group_id AND m.left_at IS NULL AND m.user_id IS NOT NULL
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.group_members m
       WHERE m.group_id = NEW.group_id AND m.left_at IS NULL AND m.user_id IS NOT NULL
         AND m.role = 'admin'
     )
  THEN
    RAISE EXCEPTION 'a group needs at least one admin: make someone else admin first'
      USING ERRCODE = 'HA409';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint

CREATE TRIGGER group_members_keep_admin
  AFTER UPDATE OF role, left_at, user_id ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION internal.enforce_group_has_admin();
--> statement-breakpoint

-- ------------------------------------------------------- rate limiting

CREATE TABLE internal.rate_limits (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  count integer NOT NULL
);
--> statement-breakpoint

-- Fixed window: true if this hit is allowed. One upsert per call.
CREATE FUNCTION app.hit_rate_limit(p_key text, p_window_seconds int, p_max int) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  hits int;
BEGIN
  INSERT INTO internal.rate_limits AS r (key, window_start, count)
  VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE SET
    count = CASE WHEN r.window_start <= now() - make_interval(secs => p_window_seconds)
                 THEN 1 ELSE r.count + 1 END,
    window_start = CASE WHEN r.window_start <= now() - make_interval(secs => p_window_seconds)
                        THEN now() ELSE r.window_start END
  RETURNING count INTO hits;

  -- Occasional cleanup of long-dead windows; cheap and keeps the table small.
  IF random() < 0.01 THEN
    DELETE FROM internal.rate_limits WHERE window_start < now() - interval '1 day';
  END IF;

  RETURN hits <= p_max;
END
$$;
--> statement-breakpoint

-- ------------------------------------------------ groups and members

-- p_id lets the client choose the id (needed for offline creates in M6).
CREATE FUNCTION app.create_group(p_name text, p_display_name text, p_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  uid uuid := app.require_user();
  gid uuid := coalesce(p_id, gen_random_uuid());
BEGIN
  INSERT INTO public.groups (id, name) VALUES (gid, internal.clean_name(p_name, 60));
  INSERT INTO public.group_members (group_id, user_id, display_name, role)
  VALUES (gid, uid, internal.clean_name(p_display_name, 40), 'admin');
  RETURN gid;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.rename_group(p_group uuid, p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM internal.require_admin(p_group);
  UPDATE public.groups SET name = internal.clean_name(p_name, 60) WHERE id = p_group;
END
$$;
--> statement-breakpoint

-- Any member may add someone who hasn't signed up yet.
CREATE FUNCTION app.add_ghost_member(p_group uuid, p_display_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  mid uuid;
BEGIN
  PERFORM internal.require_member(p_group);
  INSERT INTO public.group_members (group_id, user_id, display_name, role)
  VALUES (p_group, NULL, internal.clean_name(p_display_name, 40), 'member')
  RETURNING id INTO mid;
  RETURN mid;
END
$$;
--> statement-breakpoint

-- Load an active member of a group the caller belongs to, or HA404.
CREATE FUNCTION internal.require_target(p_member uuid) RETURNS public.group_members
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  target public.group_members;
BEGIN
  SELECT * INTO target FROM public.group_members m
  WHERE m.id = p_member AND m.left_at IS NULL AND app.is_member(m.group_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member not found' USING ERRCODE = 'HA404';
  END IF;
  RETURN target;
END
$$;
--> statement-breakpoint

-- You may rename yourself or a ghost; admins may rename anyone.
CREATE FUNCTION app.rename_member(p_member uuid, p_display_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  target public.group_members := internal.require_target(p_member);
  me public.group_members := internal.require_member(target.group_id);
BEGIN
  IF me.role <> 'admin' AND target.id <> me.id AND target.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'you can only rename yourself or someone not signed up yet'
      USING ERRCODE = 'HA403';
  END IF;
  UPDATE public.group_members SET display_name = internal.clean_name(p_display_name, 40)
  WHERE id = p_member;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.set_member_role(p_member uuid, p_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  target public.group_members := internal.require_target(p_member);
BEGIN
  PERFORM internal.require_admin(target.group_id);
  IF p_role NOT IN ('admin', 'member') THEN
    RAISE EXCEPTION 'unknown role' USING ERRCODE = 'HA422';
  END IF;
  IF target.user_id IS NULL AND p_role = 'admin' THEN
    RAISE EXCEPTION 'someone who hasn''t signed up yet can''t be an admin' USING ERRCODE = 'HA409';
  END IF;
  UPDATE public.group_members SET role = p_role WHERE id = p_member;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.remove_member(p_member uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  target public.group_members := internal.require_target(p_member);
  me public.group_members := internal.require_admin(target.group_id);
BEGIN
  IF target.id = me.id THEN
    RAISE EXCEPTION 'use leave to remove yourself' USING ERRCODE = 'HA409';
  END IF;
  UPDATE public.group_members SET left_at = now() WHERE id = p_member;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.leave_group(p_group uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members := internal.require_member(p_group);
BEGIN
  UPDATE public.group_members SET left_at = now() WHERE id = me.id;
END
$$;
--> statement-breakpoint

-- ----------------------------------------------------------- invites

-- The app generates a 256-bit token, puts it in the link, and passes only its
-- SHA-256 here. Any member may invite. A targeted invite lets one person
-- claim a specific ghost member, so it is single-use.
CREATE FUNCTION app.create_invite(
  p_group uuid,
  p_token_hash bytea,
  p_expires_in_seconds int,
  p_max_uses int,
  p_target_member uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members := internal.require_member(p_group);
  iid uuid;
BEGIN
  IF p_expires_in_seconds NOT BETWEEN 3600 AND 30 * 86400 THEN
    RAISE EXCEPTION 'an invite lasts between 1 hour and 30 days' USING ERRCODE = 'HA422';
  END IF;
  IF p_max_uses NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'an invite can be used 1 to 50 times' USING ERRCODE = 'HA422';
  END IF;
  IF p_target_member IS NOT NULL THEN
    IF p_max_uses <> 1 THEN
      RAISE EXCEPTION 'an invite for a specific person is single-use' USING ERRCODE = 'HA422';
    END IF;
    PERFORM 1 FROM public.group_members m
    WHERE m.id = p_target_member AND m.group_id = p_group
      AND m.user_id IS NULL AND m.left_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'that person has already joined or was removed' USING ERRCODE = 'HA409';
    END IF;
  END IF;

  INSERT INTO public.invites
    (group_id, token_hash, created_by_member_id, target_member_id, max_uses, expires_at)
  VALUES
    (p_group, p_token_hash, me.id, p_target_member, p_max_uses,
     now() + make_interval(secs => p_expires_in_seconds))
  RETURNING id INTO iid;
  RETURN iid;
END
$$;
--> statement-breakpoint

-- The person who made an invite, or any admin, may revoke it.
CREATE FUNCTION app.revoke_invite(p_invite uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  inv public.invites;
  me public.group_members;
BEGIN
  SELECT * INTO inv FROM public.invites WHERE id = p_invite;
  IF NOT FOUND OR NOT app.is_member(inv.group_id) THEN
    RAISE EXCEPTION 'invite not found' USING ERRCODE = 'HA404';
  END IF;
  me := internal.require_member(inv.group_id);
  IF me.role <> 'admin' AND inv.created_by_member_id <> me.id THEN
    RAISE EXCEPTION 'only admins can revoke other people''s invites' USING ERRCODE = 'HA403';
  END IF;
  UPDATE public.invites SET revoked_at = coalesce(revoked_at, now()) WHERE id = p_invite;
END
$$;
--> statement-breakpoint

-- What the join page shows before anyone accepts. Works signed out. An
-- invalid, expired, revoked or used-up invite returns one generic row, so a
-- prober can't tell those cases apart.
CREATE FUNCTION app.invite_preview(p_token_hash bytea)
RETURNS TABLE (status text, group_id uuid, group_name text, inviter_name text,
               target_name text, member_count int)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  inv public.invites;
BEGIN
  SELECT * INTO inv FROM public.invites i WHERE i.token_hash = p_token_hash;
  IF NOT FOUND OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::int;
    RETURN;
  END IF;
  IF app.is_member(inv.group_id) THEN
    status := 'member';
  ELSIF inv.use_count >= inv.max_uses
     OR (inv.target_member_id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM public.group_members m
           WHERE m.id = inv.target_member_id AND m.user_id IS NULL AND m.left_at IS NULL)) THEN
    RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::int;
    RETURN;
  ELSE
    status := 'valid';
  END IF;

  RETURN QUERY
  SELECT status, g.id, g.name, inviter.display_name, target.display_name,
         (SELECT count(*)::int FROM public.group_members m
          WHERE m.group_id = g.id AND m.left_at IS NULL)
  FROM public.groups g
  JOIN public.group_members inviter ON inviter.id = inv.created_by_member_id
  LEFT JOIN public.group_members target ON target.id = inv.target_member_id
  WHERE g.id = inv.group_id;
END
$$;
--> statement-breakpoint

-- Join through an invite. The invite row is locked, so concurrent redemptions
-- of the last use are serialised: exactly one wins. Returns the group id.
CREATE FUNCTION app.redeem_invite(p_token_hash bytea, p_display_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  uid uuid := app.require_user();
  inv public.invites;
  existing public.group_members;
  new_role text;
BEGIN
  SELECT * INTO inv FROM public.invites i WHERE i.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR inv.revoked_at IS NOT NULL OR inv.expires_at <= now() THEN
    RAISE EXCEPTION 'invalid or expired invite' USING ERRCODE = 'HA404';
  END IF;

  SELECT * INTO existing FROM public.group_members m
  WHERE m.group_id = inv.group_id AND m.user_id = uid;

  -- Already in: succeed without spending a use.
  IF FOUND AND existing.left_at IS NULL THEN
    RETURN inv.group_id;
  END IF;

  IF inv.use_count >= inv.max_uses THEN
    RAISE EXCEPTION 'invalid or expired invite' USING ERRCODE = 'HA404';
  END IF;

  -- If every signed-up member has left (only ghosts remain), whoever joins
  -- next looks after the group, so the keep-an-admin rule still holds.
  PERFORM 1 FROM public.groups g WHERE g.id = inv.group_id FOR UPDATE;
  new_role := CASE WHEN EXISTS (
      SELECT 1 FROM public.group_members m
      WHERE m.group_id = inv.group_id AND m.left_at IS NULL AND m.user_id IS NOT NULL)
    THEN 'member' ELSE 'admin' END;

  IF inv.target_member_id IS NOT NULL THEN
    IF existing.id IS NOT NULL THEN
      -- They have an old (left) member row; claiming a second identity in the
      -- same group would split their history. An admin can sort it out.
      RAISE EXCEPTION 'you were in this group before: ask an admin to add you back'
        USING ERRCODE = 'HA409';
    END IF;
    UPDATE public.group_members
    SET user_id = uid, joined_at = now(), role = new_role
    WHERE id = inv.target_member_id AND user_id IS NULL AND left_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid or expired invite' USING ERRCODE = 'HA404';
    END IF;
  ELSIF existing.id IS NOT NULL THEN
    UPDATE public.group_members
    SET left_at = NULL, role = new_role, joined_at = now(),
        display_name = internal.clean_name(p_display_name, 40)
    WHERE id = existing.id;
  ELSE
    INSERT INTO public.group_members (group_id, user_id, display_name, role)
    VALUES (inv.group_id, uid, internal.clean_name(p_display_name, 40), new_role);
  END IF;

  UPDATE public.invites SET use_count = use_count + 1 WHERE id = inv.id;
  RETURN inv.group_id;
END
$$;
--> statement-breakpoint

-- ------------------------------------------------------- function grants

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app, internal FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO hisaab_app;
