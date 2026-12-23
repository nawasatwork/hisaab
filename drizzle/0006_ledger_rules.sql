-- 0006_ledger_rules: the rules that make the ledger trustworthy (ADR 0009).
--
-- Tables come from 0005 (generated). This file adds what Drizzle can't say:
--   * privileges: the app reads the ledger through RLS and writes nothing;
--   * a gapless per-group sequence, assigned by trigger so no writer picks it;
--   * append-only: UPDATE, DELETE and TRUNCATE refused, even for the owner;
--   * a deferred integrity check run at COMMIT on every new version;
--   * a currency that can't change once a group has expenses;
--   * the checked write functions and the balance query.
--
-- "Belongs to this group" is not here: composite foreign keys in 0005
-- already make Postgres refuse a payer or split member from another group.

-- ---------------------------------------------------------- privileges

-- 0000's default privileges gave hisaab_app SELECT and INSERT on new tables.
-- Ledger writes go through the functions below, so take INSERT back.
REVOKE INSERT ON public.expenses, public.expense_versions, public.expense_splits,
  public.ledger_events FROM hisaab_app;
--> statement-breakpoint

-- ------------------------------------------------- gapless sequence

-- One row per group: the last seq handed out. Upserting it row-locks it until
-- COMMIT, so concurrent writers in one group queue up, and a rollback undoes
-- the increment with everything else. A global SEQUENCE would skip numbers
-- on rollback, and M6's "give me events after N" must never miss one.
CREATE TABLE internal.group_counters (
  group_id uuid PRIMARY KEY REFERENCES public.groups (id),
  last_seq bigint NOT NULL CHECK (last_seq >= 1)
);
--> statement-breakpoint

CREATE FUNCTION internal.assign_ledger_seq() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO internal.group_counters AS c (group_id, last_seq)
  VALUES (NEW.group_id, 1)
  ON CONFLICT (group_id) DO UPDATE SET last_seq = c.last_seq + 1
  RETURNING c.last_seq INTO NEW.seq;
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- Whatever seq a writer passes is overwritten: the counter is the only source.
CREATE TRIGGER ledger_events_assign_seq
  BEFORE INSERT ON public.ledger_events
  FOR EACH ROW EXECUTE FUNCTION internal.assign_ledger_seq();
--> statement-breakpoint

-- ---------------------------------------------------------- append-only

CREATE FUNCTION internal.refuse_ledger_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'the ledger is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'HA409';
END
$$;
--> statement-breakpoint

CREATE TRIGGER expenses_append_only BEFORE UPDATE OR DELETE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER expenses_no_truncate BEFORE TRUNCATE ON public.expenses
  FOR EACH STATEMENT EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER expense_versions_append_only BEFORE UPDATE OR DELETE ON public.expense_versions
  FOR EACH ROW EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER expense_versions_no_truncate BEFORE TRUNCATE ON public.expense_versions
  FOR EACH STATEMENT EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER expense_splits_append_only BEFORE UPDATE OR DELETE ON public.expense_splits
  FOR EACH ROW EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER expense_splits_no_truncate BEFORE TRUNCATE ON public.expense_splits
  FOR EACH STATEMENT EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER ledger_events_append_only BEFORE UPDATE OR DELETE ON public.ledger_events
  FOR EACH ROW EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint
CREATE TRIGGER ledger_events_no_truncate BEFORE TRUNCATE ON public.ledger_events
  FOR EACH STATEMENT EXECUTE FUNCTION internal.refuse_ledger_change();
--> statement-breakpoint

-- -------------------------------------------------- integrity at COMMIT

-- Everything one version must satisfy once its splits and event exist:
--   * versions are consecutive, and nothing follows a deletion;
--   * at least one split, and the splits sum EXACTLY to the amount;
--   * weights match the split type (1 for equal, basis points summing to
--     10,000 for percentages, none for exact);
--   * for computed types, each share is the exact share rounded down, or
--     that plus 1 paisa: largest remainder can never do worse, so a rigged
--     "equal" split is refused even if someone bypasses the app;
--   * the change is recorded as exactly one ledger event.
-- SECURITY DEFINER because a deferred trigger fires at COMMIT, outside the
-- function that did the insert, as hisaab_app.
CREATE FUNCTION internal.check_expense_version(p_expense uuid, p_version int) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v public.expense_versions;
  prev public.expense_versions;
  n int;
  total numeric;
  weight_sum numeric;
  null_weights int;
  non_unit_weights int;
  unfair int;
BEGIN
  SELECT * INTO v FROM public.expense_versions
  WHERE expense_id = p_expense AND version = p_version;
  IF NOT FOUND THEN
    RETURN; -- the version-level FK already guarantees it exists for a split
  END IF;

  IF p_version > 1 THEN
    SELECT * INTO prev FROM public.expense_versions
    WHERE expense_id = p_expense AND version = p_version - 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'expense versions must be consecutive' USING ERRCODE = 'HA422';
    END IF;
    IF prev.deleted THEN
      RAISE EXCEPTION 'a deleted expense can''t be changed' USING ERRCODE = 'HA409';
    END IF;
  END IF;

  SELECT count(*), coalesce(sum(s.amount), 0), coalesce(sum(s.weight), 0),
         count(*) FILTER (WHERE s.weight IS NULL),
         count(*) FILTER (WHERE s.weight IS DISTINCT FROM 1)
    INTO n, total, weight_sum, null_weights, non_unit_weights
  FROM public.expense_splits s
  WHERE s.expense_id = p_expense AND s.version = p_version;

  IF n = 0 THEN
    RAISE EXCEPTION 'an expense needs at least one person to split it' USING ERRCODE = 'HA422';
  END IF;
  IF total <> v.amount THEN
    RAISE EXCEPTION 'the split adds up to % but the amount is %', total, v.amount
      USING ERRCODE = 'HA422';
  END IF;

  IF v.split_type = 'exact' THEN
    IF null_weights <> n THEN
      RAISE EXCEPTION 'an exact split has no weights' USING ERRCODE = 'HA422';
    END IF;
  ELSE
    IF null_weights > 0 THEN
      RAISE EXCEPTION 'every person in this split needs a weight' USING ERRCODE = 'HA422';
    END IF;
    IF v.split_type = 'equal' AND non_unit_weights > 0 THEN
      RAISE EXCEPTION 'an equal split weighs everyone the same' USING ERRCODE = 'HA422';
    END IF;
    IF v.split_type = 'percentages' AND weight_sum <> 10000 THEN
      RAISE EXCEPTION 'percentages must add up to exactly 100%%' USING ERRCODE = 'HA422';
    END IF;
    -- numeric, not bigint: amount × weight can exceed 2^63.
    SELECT count(*) INTO unfair
    FROM public.expense_splits s
    WHERE s.expense_id = p_expense AND s.version = p_version
      AND (s.amount - div(v.amount::numeric * s.weight, weight_sum)) NOT IN (0, 1);
    IF unfair > 0 THEN
      RAISE EXCEPTION 'a share is more than 1 paisa away from its exact amount'
        USING ERRCODE = 'HA422';
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.ledger_events e WHERE e.expense_id = p_expense AND e.version = p_version
  ) THEN
    RAISE EXCEPTION 'every change needs a ledger event' USING ERRCODE = 'HA422';
  END IF;
END
$$;
--> statement-breakpoint

CREATE FUNCTION internal.check_expense_version_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM internal.check_expense_version(NEW.expense_id, NEW.version);
  RETURN NULL;
END
$$;
--> statement-breakpoint

-- On both tables: adding a split to an already-committed version is caught too.
CREATE CONSTRAINT TRIGGER expense_versions_integrity
  AFTER INSERT ON public.expense_versions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION internal.check_expense_version_trigger();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER expense_splits_integrity
  AFTER INSERT ON public.expense_splits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION internal.check_expense_version_trigger();
--> statement-breakpoint

-- ----------------------------------------------------------- currency

CREATE FUNCTION internal.lock_group_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.currency IS DISTINCT FROM OLD.currency
     AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.group_id = NEW.id) THEN
    RAISE EXCEPTION 'the currency can''t change once a group has expenses'
      USING ERRCODE = 'HA409';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint

CREATE TRIGGER groups_lock_currency
  BEFORE UPDATE OF currency ON public.groups
  FOR EACH ROW EXECUTE FUNCTION internal.lock_group_currency();
--> statement-breakpoint

CREATE FUNCTION internal.require_currency(p_currency text) RETURNS text
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  -- Mirrors CURRENCIES in src/db/schema.ts and the groups_currency_valid check.
  IF p_currency IS NULL OR p_currency NOT IN ('PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'CAD', 'AUD') THEN
    RAISE EXCEPTION 'unsupported currency' USING ERRCODE = 'HA422';
  END IF;
  RETURN p_currency;
END
$$;
--> statement-breakpoint

-- create_group gains a currency. A new parameter is a new signature, so drop
-- and recreate rather than leave an overload behind.
DROP FUNCTION app.create_group(text, text, uuid);
--> statement-breakpoint

CREATE FUNCTION app.create_group(
  p_name text, p_display_name text, p_id uuid DEFAULT NULL, p_currency text DEFAULT 'PKR'
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  uid uuid := app.require_user();
  gid uuid := coalesce(p_id, gen_random_uuid());
BEGIN
  INSERT INTO public.groups (id, name, currency)
  VALUES (gid, internal.clean_name(p_name, 60), internal.require_currency(p_currency));
  INSERT INTO public.group_members (group_id, user_id, display_name, role)
  VALUES (gid, uid, internal.clean_name(p_display_name, 40), 'admin');
  RETURN gid;
END
$$;
--> statement-breakpoint

CREATE FUNCTION app.set_group_currency(p_group uuid, p_currency text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  PERFORM internal.require_admin(p_group);
  UPDATE public.groups SET currency = internal.require_currency(p_currency) WHERE id = p_group;
END
$$;
--> statement-breakpoint

-- --------------------------------------------------------- write helpers

CREATE FUNCTION internal.clean_description(p_text text) RETURNS text
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  cleaned text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
BEGIN
  IF char_length(cleaned) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'a description must be 1 to 100 characters' USING ERRCODE = 'HA422';
  END IF;
  RETURN cleaned;
END
$$;
--> statement-breakpoint

-- Does version (p_expense, p_version) hold exactly this content? Used to make
-- a retried request return what the first attempt wrote.
CREATE FUNCTION internal.version_matches(
  p_expense uuid, p_version int,
  p_description text, p_amount bigint, p_payer uuid, p_split_type text, p_spent_on date,
  p_members uuid[], p_amounts bigint[], p_weights int[]
) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.expense_versions v
    WHERE v.expense_id = p_expense AND v.version = p_version AND NOT v.deleted
      AND v.description = btrim(regexp_replace(coalesce(p_description, ''), '\s+', ' ', 'g'))
      AND v.amount = p_amount AND v.payer_member_id = p_payer
      AND v.split_type = p_split_type AND v.spent_on = p_spent_on
  )
  AND (
    SELECT coalesce(array_agg(row(s.member_id, s.amount, s.weight)::text ORDER BY s.member_id), '{}')
    FROM public.expense_splits s WHERE s.expense_id = p_expense AND s.version = p_version
  ) = (
    SELECT coalesce(array_agg(row(x.m, x.a, x.w)::text ORDER BY x.m), '{}')
    FROM unnest(
      p_members, p_amounts,
      coalesce(p_weights, array_fill(NULL::int, ARRAY[cardinality(p_members)]))
    ) AS x (m, a, w)
  )
$$;
--> statement-breakpoint

-- Validate and write one version, its splits and its event. p_allowed lists
-- people who may appear even if they've left the group since (the people
-- already on the version being revised), so old expenses stay editable.
CREATE FUNCTION internal.write_version(
  p_expense uuid, p_version int, p_group uuid, p_author uuid, p_kind text,
  p_description text, p_amount bigint, p_payer uuid, p_split_type text, p_spent_on date,
  p_members uuid[], p_amounts bigint[], p_weights int[], p_allowed uuid[]
) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  n int := coalesce(cardinality(p_members), 0);
  people uuid[];
  found_people int;
BEGIN
  IF p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 10000000000 THEN
    RAISE EXCEPTION 'the amount must be between 0.01 and 100,000,000' USING ERRCODE = 'HA422';
  END IF;
  IF p_split_type IS NULL OR p_split_type NOT IN ('equal', 'shares', 'percentages', 'exact') THEN
    RAISE EXCEPTION 'unknown split type' USING ERRCODE = 'HA422';
  END IF;
  IF p_spent_on IS NULL OR p_spent_on < date '2000-01-01' OR p_spent_on > current_date + 1 THEN
    RAISE EXCEPTION 'the date must be between 2000 and today' USING ERRCODE = 'HA422';
  END IF;
  IF n = 0 THEN
    RAISE EXCEPTION 'an expense needs at least one person to split it' USING ERRCODE = 'HA422';
  END IF;
  IF n > 100 OR cardinality(p_amounts) IS DISTINCT FROM n
     OR (p_weights IS NOT NULL AND cardinality(p_weights) <> n)
     OR array_position(p_members, NULL) IS NOT NULL
     OR array_position(p_amounts, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT m) FROM unnest(p_members) AS m) <> n THEN
    RAISE EXCEPTION 'the split is malformed' USING ERRCODE = 'HA422';
  END IF;

  people := array(SELECT DISTINCT x FROM unnest(p_members || p_payer) AS x);
  SELECT count(*) INTO found_people
  FROM public.group_members m
  WHERE m.group_id = p_group AND m.id = ANY (people)
    AND (m.left_at IS NULL OR m.id = ANY (p_allowed));
  IF p_payer IS NULL OR found_people <> cardinality(people) THEN
    RAISE EXCEPTION 'everyone in an expense must be in the group' USING ERRCODE = 'HA422';
  END IF;

  INSERT INTO public.expense_versions
    (expense_id, version, group_id, description, amount, payer_member_id, split_type,
     spent_on, deleted, author_member_id)
  VALUES
    (p_expense, p_version, p_group, internal.clean_description(p_description), p_amount,
     p_payer, p_split_type, p_spent_on, false, p_author);

  INSERT INTO public.expense_splits (expense_id, version, group_id, member_id, amount, weight)
  SELECT p_expense, p_version, p_group, x.m, x.a, x.w
  FROM unnest(p_members, p_amounts, coalesce(p_weights, array_fill(NULL::int, ARRAY[n])))
    AS x (m, a, w);

  INSERT INTO public.ledger_events (group_id, seq, kind, expense_id, version, actor_member_id)
  VALUES (p_group, 0, p_kind, p_expense, p_version, p_author);

  -- Check now for an immediate, readable error; the deferred trigger checks
  -- again at COMMIT for anything written without this function.
  PERFORM internal.check_expense_version(p_expense, p_version);
END
$$;
--> statement-breakpoint

-- Load an expense the caller can act on, lock it, and return its latest
-- version. Outsiders get "not found" whether or not it exists.
CREATE FUNCTION internal.lock_expense(p_expense uuid, OUT me public.group_members,
  OUT latest public.expense_versions)
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  gid uuid;
BEGIN
  SELECT e.group_id INTO gid FROM public.expenses e WHERE e.id = p_expense;
  IF NOT FOUND OR NOT app.is_member(gid) THEN
    RAISE EXCEPTION 'expense not found' USING ERRCODE = 'HA404';
  END IF;
  me := internal.require_member(gid);
  -- Serialise changes to one expense, so "expected version" checks are exact.
  PERFORM 1 FROM public.expenses e WHERE e.id = p_expense FOR UPDATE;
  SELECT * INTO latest FROM public.expense_versions v
  WHERE v.expense_id = p_expense ORDER BY v.version DESC LIMIT 1;
END
$$;
--> statement-breakpoint

-- ------------------------------------------------------ write functions

-- p_id is chosen by the client and is the idempotency key: the same id with
-- the same content returns the existing expense (a retried request), the
-- same id with different content is refused (a reused id can't overwrite).
CREATE FUNCTION app.add_expense(
  p_id uuid, p_group uuid, p_description text, p_amount bigint, p_payer uuid,
  p_split_type text, p_spent_on date, p_members uuid[], p_amounts bigint[], p_weights int[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members := internal.require_member(p_group);
  inserted uuid;
BEGIN
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'an expense needs an id' USING ERRCODE = 'HA422';
  END IF;
  -- Holds off a concurrent currency change until this commits.
  PERFORM 1 FROM public.groups g WHERE g.id = p_group FOR SHARE;

  -- A concurrent insert of the same id waits here for the other to commit,
  -- then takes the "already exists" branch: never two expenses.
  INSERT INTO public.expenses (id, group_id) VALUES (p_id, p_group)
  ON CONFLICT (id) DO NOTHING
  RETURNING id INTO inserted;

  IF inserted IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = p_id AND e.group_id = p_group)
       AND internal.version_matches(p_id, 1, p_description, p_amount, p_payer, p_split_type,
                                    p_spent_on, p_members, p_amounts, p_weights) THEN
      RETURN p_id;
    END IF;
    RAISE EXCEPTION 'that expense id is already used for a different expense'
      USING ERRCODE = 'HA409';
  END IF;

  PERFORM internal.write_version(p_id, 1, p_group, me.id, 'expense.created',
    p_description, p_amount, p_payer, p_split_type, p_spent_on,
    p_members, p_amounts, p_weights, '{}');
  RETURN p_id;
END
$$;
--> statement-breakpoint

-- Any active member may edit (tech-lead decision, ADR 0009). p_expected_version
-- is the version the editor saw: if someone changed it since, refuse rather
-- than silently overwrite their edit. Returns the new latest version.
CREATE FUNCTION app.revise_expense(
  p_expense uuid, p_expected_version int,
  p_description text, p_amount bigint, p_payer uuid, p_split_type text, p_spent_on date,
  p_members uuid[], p_amounts bigint[], p_weights int[]
) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members;
  latest public.expense_versions;
  locked record;
  allowed uuid[];
BEGIN
  SELECT * INTO locked FROM internal.lock_expense(p_expense);
  me := locked.me;
  latest := locked.latest;

  IF internal.version_matches(p_expense, latest.version, p_description, p_amount, p_payer,
                              p_split_type, p_spent_on, p_members, p_amounts, p_weights)
     AND (latest.version = p_expected_version
          OR (latest.version = p_expected_version + 1 AND latest.author_member_id = me.id)) THEN
    RETURN latest.version; -- nothing changed, or a retry of an edit that already landed
  END IF;
  IF latest.deleted THEN
    RAISE EXCEPTION 'this expense was deleted' USING ERRCODE = 'HA409';
  END IF;
  IF latest.version <> p_expected_version THEN
    RAISE EXCEPTION 'someone else changed this expense: reload and try again'
      USING ERRCODE = 'HA409';
  END IF;

  allowed := array(
    SELECT s.member_id FROM public.expense_splits s
    WHERE s.expense_id = p_expense AND s.version = latest.version
  ) || latest.payer_member_id;

  PERFORM internal.write_version(p_expense, latest.version + 1, latest.group_id, me.id,
    'expense.revised', p_description, p_amount, p_payer, p_split_type, p_spent_on,
    p_members, p_amounts, p_weights, allowed);
  RETURN latest.version + 1;
END
$$;
--> statement-breakpoint

-- A deletion is one more version: the last content, marked deleted, so the
-- history still shows what was removed and by whom.
CREATE FUNCTION app.delete_expense(p_expense uuid, p_expected_version int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members;
  latest public.expense_versions;
  locked record;
  next_version int;
BEGIN
  SELECT * INTO locked FROM internal.lock_expense(p_expense);
  me := locked.me;
  latest := locked.latest;

  IF latest.deleted THEN
    IF latest.version = p_expected_version + 1 AND latest.author_member_id = me.id THEN
      RETURN latest.version; -- a retry of a delete that already landed
    END IF;
    RAISE EXCEPTION 'this expense was already deleted' USING ERRCODE = 'HA409';
  END IF;
  IF latest.version <> p_expected_version THEN
    RAISE EXCEPTION 'someone else changed this expense: reload and try again'
      USING ERRCODE = 'HA409';
  END IF;

  next_version := latest.version + 1;
  INSERT INTO public.expense_versions
    (expense_id, version, group_id, description, amount, payer_member_id, split_type,
     spent_on, deleted, author_member_id)
  VALUES
    (p_expense, next_version, latest.group_id, latest.description, latest.amount,
     latest.payer_member_id, latest.split_type, latest.spent_on, true, me.id);
  INSERT INTO public.expense_splits (expense_id, version, group_id, member_id, amount, weight)
  SELECT s.expense_id, next_version, s.group_id, s.member_id, s.amount, s.weight
  FROM public.expense_splits s
  WHERE s.expense_id = p_expense AND s.version = latest.version;
  INSERT INTO public.ledger_events (group_id, seq, kind, expense_id, version, actor_member_id)
  VALUES (latest.group_id, 0, 'expense.deleted', p_expense, next_version, me.id);

  PERFORM internal.check_expense_version(p_expense, next_version);
  RETURN next_version;
END
$$;
--> statement-breakpoint

-- ----------------------------------------------------------- balances

-- Derived on read (ADR 0009): Σ paid − Σ owed over the latest version of each
-- expense, skipping deleted ones. SECURITY INVOKER: RLS applies, so an
-- outsider gets no rows. Every member is listed, including ones who left,
-- because someone who left can still owe or be owed.
CREATE FUNCTION app.group_balances(p_group uuid)
RETURNS TABLE (member_id uuid, paid bigint, owed bigint, balance bigint)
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
  )
  SELECT m.id,
         coalesce(p.total, 0)::bigint,
         coalesce(o.total, 0)::bigint,
         (coalesce(p.total, 0) - coalesce(o.total, 0))::bigint
  FROM public.group_members m
  LEFT JOIN paid p ON p.member_id = m.id
  LEFT JOIN owed o ON o.member_id = m.id
  WHERE m.group_id = p_group
$$;
--> statement-breakpoint

-- ------------------------------------------------------------------ RLS

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.expense_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.expense_splits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.ledger_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE POLICY expenses_select_members ON public.expenses
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint
CREATE POLICY expense_versions_select_members ON public.expense_versions
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint
CREATE POLICY expense_splits_select_members ON public.expense_splits
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint
CREATE POLICY ledger_events_select_members ON public.ledger_events
  FOR SELECT TO hisaab_app USING (app.is_member(group_id));
--> statement-breakpoint

-- ------------------------------------------------------------ privileges

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app, internal FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO hisaab_app;
