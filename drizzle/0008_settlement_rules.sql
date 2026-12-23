-- 0008_settlement_rules: payments between members (ADR 0010).
--
-- Same shape and guarantees as expenses in 0006:
--   * the app reads through RLS and writes only through checked functions;
--   * history is append-only, even for the owner;
--   * a deferred check at COMMIT: versions consecutive, nothing after a
--     deletion, exactly one ledger event per version;
--   * idempotent record (client-chosen id), optimistic revise and delete.
-- Both people belong to the group by composite foreign keys (0007), and
-- "from" and "to" differ by a check.

REVOKE INSERT ON public.settlements, public.settlement_versions FROM hisaab_app;
--> statement-breakpoint

-- ---------------------------------------------------------- append-only

CREATE TRIGGER settlements_append_only BEFORE UPDATE OR DELETE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER settlements_no_truncate BEFORE TRUNCATE ON public.settlements
  FOR EACH STATEMENT EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER settlement_versions_append_only BEFORE UPDATE OR DELETE ON public.settlement_versions
  FOR EACH ROW EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER settlement_versions_no_truncate BEFORE TRUNCATE ON public.settlement_versions
  FOR EACH STATEMENT EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint

-- -------------------------------------------------- integrity at COMMIT

CREATE FUNCTION internal.check_settlement_version(p_settlement uuid, p_version int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  prev public.settlement_versions;
BEGIN
  IF p_version > 1 THEN
    SELECT * INTO prev FROM public.settlement_versions
    WHERE settlement_id = p_settlement AND version = p_version - 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'payment versions must be consecutive' USING ERRCODE = 'HA422';
    END IF;
    IF prev.deleted THEN
      RAISE EXCEPTION 'a deleted payment can''t be changed' USING ERRCODE = 'HA409';
    END IF;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.ledger_events e
    WHERE e.settlement_id = p_settlement AND e.version = p_version
  ) THEN
    RAISE EXCEPTION 'every change needs a ledger event' USING ERRCODE = 'HA422';
  END IF;
END
$$;
--> statement-breakpoint

CREATE FUNCTION internal.check_settlement_version_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM internal.check_settlement_version(NEW.settlement_id, NEW.version);
  RETURN NULL;
END
$$;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER settlement_versions_integrity
  AFTER INSERT ON public.settlement_versions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION internal.check_settlement_version_trigger();
--> statement-breakpoint

-- ---------------------------------------------------------- helpers

CREATE FUNCTION internal.clean_note(p_note text) RETURNS text
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  cleaned text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), '');
BEGIN
  IF char_length(cleaned) > 100 THEN
    RAISE EXCEPTION 'a note can be at most 100 characters' USING ERRCODE = 'HA422';
  END IF;
  RETURN cleaned;
END
$$;
--> statement-breakpoint

CREATE FUNCTION internal.payment_matches(
  p_settlement uuid, p_version int, p_from uuid, p_to uuid, p_amount bigint,
  p_settled_on date, p_method text, p_note text
) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.settlement_versions v
    WHERE v.settlement_id = p_settlement AND v.version = p_version AND NOT v.deleted
      AND v.from_member_id = p_from AND v.to_member_id = p_to AND v.amount = p_amount
      AND v.settled_on = p_settled_on
      AND v.method IS NOT DISTINCT FROM p_method
      AND v.note IS NOT DISTINCT FROM internal.clean_note(p_note)
  )
$$;
--> statement-breakpoint

-- Validate and write one payment version and its event. p_allowed: people
-- who may appear even though they've left (those on the version revised).
CREATE FUNCTION internal.write_payment(
  p_settlement uuid, p_version int, p_group uuid, p_author uuid, p_kind text,
  p_from uuid, p_to uuid, p_amount bigint, p_settled_on date, p_method text, p_note text,
  p_allowed uuid[]
) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  found_people int;
BEGIN
  IF p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000000 THEN
    RAISE EXCEPTION 'the amount must be between 0.01 and 100,000,000' USING ERRCODE = 'HA422';
  END IF;
  IF p_settled_on IS NULL OR p_settled_on < date '2000-01-01' OR p_settled_on > current_date + 1 THEN
    RAISE EXCEPTION 'the date must be between 2000 and today' USING ERRCODE = 'HA422';
  END IF;
  IF p_method IS NOT NULL AND p_method NOT IN ('cash', 'bank', 'jazzcash', 'easypaisa', 'other') THEN
    RAISE EXCEPTION 'unknown payment method' USING ERRCODE = 'HA422';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN
    RAISE EXCEPTION 'a payment needs two different people' USING ERRCODE = 'HA422';
  END IF;
  SELECT count(*) INTO found_people
  FROM public.group_members m
  WHERE m.group_id = p_group AND m.id IN (p_from, p_to)
    AND (m.left_at IS NULL OR m.id = ANY (p_allowed));
  IF found_people <> 2 THEN
    RAISE EXCEPTION 'both people must be in the group' USING ERRCODE = 'HA422';
  END IF;

  INSERT INTO public.settlement_versions
    (settlement_id, version, group_id, from_member_id, to_member_id, amount, settled_on,
     method, note, deleted, author_member_id)
  VALUES
    (p_settlement, p_version, p_group, p_from, p_to, p_amount, p_settled_on,
     p_method, internal.clean_note(p_note), false, p_author);
  INSERT INTO public.ledger_events (group_id, seq, kind, settlement_id, version, actor_member_id)
  VALUES (p_group, 0, p_kind, p_settlement, p_version, p_author);
  PERFORM internal.check_settlement_version(p_settlement, p_version);
END
$$;
--> statement-breakpoint

CREATE FUNCTION internal.lock_settlement(p_settlement uuid, OUT me public.group_members,
  OUT latest public.settlement_versions)
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  gid uuid;
BEGIN
  SELECT s.group_id INTO gid FROM public.settlements s WHERE s.id = p_settlement;
  IF NOT FOUND OR NOT app.is_member(gid) THEN
    RAISE EXCEPTION 'payment not found' USING ERRCODE = 'HA404';
  END IF;
  me := internal.require_member(gid);
  PERFORM 1 FROM public.settlements s WHERE s.id = p_settlement FOR UPDATE;
  SELECT * INTO latest FROM public.settlement_versions v
  WHERE v.settlement_id = p_settlement ORDER BY v.version DESC LIMIT 1;
END
$$;
--> statement-breakpoint

-- ------------------------------------------------------ write functions

-- Any active member may record a payment between any two members, and it
-- counts at once (tech-lead decision, ADR 0010). Idempotent on p_id.
CREATE FUNCTION app.record_payment(
  p_id uuid, p_group uuid, p_from uuid, p_to uuid, p_amount bigint, p_settled_on date,
  p_method text, p_note text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members := internal.require_member(p_group);
  inserted uuid;
BEGIN
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'a payment needs an id' USING ERRCODE = 'HA422';
  END IF;
  INSERT INTO public.settlements (id, group_id) VALUES (p_id, p_group)
  ON CONFLICT (id) DO NOTHING
  RETURNING id INTO inserted;
  IF inserted IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.settlements s WHERE s.id = p_id AND s.group_id = p_group)
       AND internal.payment_matches(p_id, 1, p_from, p_to, p_amount, p_settled_on,
                                    p_method, p_note) THEN
      RETURN p_id;
    END IF;
    RAISE EXCEPTION 'that payment id is already used for a different payment'
      USING ERRCODE = 'HA409';
  END IF;
  PERFORM internal.write_payment(p_id, 1, p_group, me.id, 'settlement.recorded',
    p_from, p_to, p_amount, p_settled_on, p_method, p_note, '{}');
  RETURN p_id;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.revise_payment(
  p_settlement uuid, p_expected_version int, p_from uuid, p_to uuid, p_amount bigint,
  p_settled_on date, p_method text, p_note text
) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  locked record;
  me public.group_members;
  latest public.settlement_versions;
BEGIN
  SELECT * INTO locked FROM internal.lock_settlement(p_settlement);
  me := locked.me;
  latest := locked.latest;

  IF internal.payment_matches(p_settlement, latest.version, p_from, p_to, p_amount,
                              p_settled_on, p_method, p_note)
     AND (latest.version = p_expected_version
          OR (latest.version = p_expected_version + 1 AND latest.author_member_id = me.id)) THEN
    RETURN latest.version;
  END IF;
  IF latest.deleted THEN
    RAISE EXCEPTION 'this payment was deleted' USING ERRCODE = 'HA409';
  END IF;
  IF latest.version <> p_expected_version THEN
    RAISE EXCEPTION 'someone else changed this payment: reload and try again'
      USING ERRCODE = 'HA409';
  END IF;
  PERFORM internal.write_payment(p_settlement, latest.version + 1, latest.group_id, me.id,
    'settlement.revised', p_from, p_to, p_amount, p_settled_on, p_method, p_note,
    ARRAY[latest.from_member_id, latest.to_member_id]);
  RETURN latest.version + 1;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.delete_payment(p_settlement uuid, p_expected_version int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  locked record;
  me public.group_members;
  latest public.settlement_versions;
  next_version int;
BEGIN
  SELECT * INTO locked FROM internal.lock_settlement(p_settlement);
  me := locked.me;
  latest := locked.latest;

  IF latest.deleted THEN
    IF latest.version = p_expected_version + 1 AND latest.author_member_id = me.id THEN
      RETURN latest.version;
    END IF;
    RAISE EXCEPTION 'this payment was already deleted' USING ERRCODE = 'HA409';
  END IF;
  IF latest.version <> p_expected_version THEN
    RAISE EXCEPTION 'someone else changed this payment: reload and try again'
      USING ERRCODE = 'HA409';
  END IF;
  next_version := latest.version + 1;
  INSERT INTO public.settlement_versions
    (settlement_id, version, group_id, from_member_id, to_member_id, amount, settled_on,
     method, note, deleted, author_member_id)
  VALUES
    (p_settlement, next_version, latest.group_id, latest.from_member_id, latest.to_member_id,
     latest.amount, latest.settled_on, latest.method, latest.note, true, me.id);
  INSERT INTO public.ledger_events (group_id, seq, kind, settlement_id, version, actor_member_id)
  VALUES (latest.group_id, 0, 'settlement.deleted', p_settlement, next_version, me.id);
  PERFORM internal.check_settlement_version(p_settlement, next_version);
  RETURN next_version;
END
$$;
--> statement-breakpoint

-- ----------------------------------------------------------- balances

-- Now includes payments: whoever paid back is credited (`sent`), whoever
-- received is debited (`received`). balance = paid − owed + sent − received,
-- which still sums to zero across the group. The return type changes, so
-- drop and recreate.
DROP FUNCTION app.group_balances(uuid);
--> statement-breakpoint

CREATE FUNCTION app.group_balances(p_group uuid)
RETURNS TABLE (member_id uuid, paid bigint, owed bigint, sent bigint, received bigint,
               balance bigint)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (v.expense_id) v.expense_id, v.version, v.amount, v.payer_member_id,
           v.deleted
    FROM public.expense_versions v
    WHERE v.group_id = p_group
    ORDER BY v.expense_id, v.version DESC
  ),
  live AS (SELECT * FROM latest WHERE NOT deleted),
  paid AS (
    SELECT l.payer_member_id AS member_id, sum(l.amount) AS total FROM live l GROUP BY 1
  ),
  owed AS (
    SELECT s.member_id, sum(s.amount) AS total
    FROM live l
    JOIN public.expense_splits s ON s.expense_id = l.expense_id AND s.version = l.version
    GROUP BY 1
  ),
  payments AS (
    SELECT DISTINCT ON (v.settlement_id) v.from_member_id, v.to_member_id, v.amount, v.deleted
    FROM public.settlement_versions v
    WHERE v.group_id = p_group
    ORDER BY v.settlement_id, v.version DESC
  ),
  sent AS (
    SELECT p.from_member_id AS member_id, sum(p.amount) AS total
    FROM payments p WHERE NOT p.deleted GROUP BY 1
  ),
  received AS (
    SELECT p.to_member_id AS member_id, sum(p.amount) AS total
    FROM payments p WHERE NOT p.deleted GROUP BY 1
  )
  SELECT m.id,
         coalesce(pd.total, 0)::bigint,
         coalesce(o.total, 0)::bigint,
         coalesce(st.total, 0)::bigint,
         coalesce(rc.total, 0)::bigint,
         (coalesce(pd.total, 0) - coalesce(o.total, 0)
          + coalesce(st.total, 0) - coalesce(rc.total, 0))::bigint
  FROM public.group_members m
  LEFT JOIN paid pd ON pd.member_id = m.id
  LEFT JOIN owed o ON o.member_id = m.id
  LEFT JOIN sent st ON st.member_id = m.id
  LEFT JOIN received rc ON rc.member_id = m.id
  WHERE m.group_id = p_group
$$;
--> statement-breakpoint

-- ------------------------------------------------------------------ RLS

ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.settlement_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY settlements_select_members ON public.settlements
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint
CREATE POLICY settlement_versions_select_members ON public.settlement_versions
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint

-- ------------------------------------------------------------ privileges

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app, internal FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO hisaab_app;
