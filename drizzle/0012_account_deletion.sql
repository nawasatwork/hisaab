-- Account deletion (ADR 0014, decision 1: anonymize).
--
-- The ledger is append-only and points at group memberships, not accounts,
-- so other people's history and balances must survive. Deleting an account:
--
--   1. In each group where you're the only admin, the longest-standing
--      other member becomes admin (a group keeps an admin: the
--      group_members_keep_admin trigger). You can't be asked later.
--   2. Invites you made and that are still open are revoked.
--   3. Each of your memberships becomes "Former member": no account, no
--      name, left the group. Expenses and payments still point at it, so
--      every balance still adds up.
--   4. Sign-in codes and rate-limit counters that carry your email are
--      deleted, then the account itself; sessions and linked sign-in
--      methods go with it (ON DELETE CASCADE).
--
-- What stays: what you wrote into shared groups (expense descriptions,
-- notes), because it's part of the group's history. docs/security.md.
--
-- SECURITY DEFINER: hisaab_app can't touch the auth schema, and that's
-- deliberate. This function is the one way it can delete an account, and
-- only the signed-in person's own.

CREATE FUNCTION app.delete_my_account() RETURNS void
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

  -- 1. Hand over admin where nobody else has it.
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

  -- 2. Open invites you made.
  UPDATE public.invites i SET revoked_at = now()
  FROM public.group_members m
  WHERE i.created_by_member_id = m.id AND m.user_id = uid AND i.revoked_at IS NULL;

  -- 3. Your memberships become "Former member".
  UPDATE public.group_members
  SET display_name = 'Former member', role = 'member', user_id = NULL,
      left_at = coalesce(left_at, now())
  WHERE user_id = uid;

  -- 4. Anything else that names you, then the account.
  DELETE FROM internal.rate_limits WHERE key = 'otp:email:' || my_email;
  DELETE FROM auth.verification WHERE position(my_email IN identifier) > 0;
  DELETE FROM auth."user" WHERE id = uid;
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.delete_my_account() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.delete_my_account() TO hisaab_app;
