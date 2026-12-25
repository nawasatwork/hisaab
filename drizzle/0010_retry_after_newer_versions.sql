-- A resent edit is recognised as done even after someone built on it
-- (ADR 0012). Found by the M6 sync simulator.
--
-- Offline sync resends a change whenever the reply was lost. Before, an edit
-- was recognised as a retry only while it was still the latest version. So:
-- Bilal's edit lands (v2) but the reply is lost; Ayesha edits on top (v3);
-- Bilal's phone resends, and was told "someone else changed this expense".
-- His phone then showed his edit as refused, though it's in the history.
--
-- Now the check is "version expected+1 exists, written by me, with exactly
-- this content": then this request already happened, whatever came after.
-- It's the same fact the old check tested, without assuming nothing
-- followed. Deletes need no change: a deleted version is always the last.
--
-- Same signatures, so CREATE OR REPLACE keeps the grants.

CREATE OR REPLACE FUNCTION app.revise_expense(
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

  -- A retry of an edit that already landed, even if others followed it.
  IF EXISTS (SELECT 1 FROM public.expense_versions v
             WHERE v.expense_id = p_expense AND v.version = p_expected_version + 1
               AND v.author_member_id = me.id)
     AND internal.version_matches(p_expense, p_expected_version + 1, p_description, p_amount,
                                  p_payer, p_split_type, p_spent_on, p_members, p_amounts,
                                  p_weights) THEN
    RETURN latest.version;
  END IF;
  -- Nothing changed.
  IF latest.version = p_expected_version
     AND internal.version_matches(p_expense, latest.version, p_description, p_amount, p_payer,
                                  p_split_type, p_spent_on, p_members, p_amounts, p_weights) THEN
    RETURN latest.version;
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

CREATE OR REPLACE FUNCTION app.revise_payment(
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

  -- A retry of an edit that already landed, even if others followed it.
  IF EXISTS (SELECT 1 FROM public.settlement_versions v
             WHERE v.settlement_id = p_settlement AND v.version = p_expected_version + 1
               AND v.author_member_id = me.id)
     AND internal.payment_matches(p_settlement, p_expected_version + 1, p_from, p_to, p_amount,
                                  p_settled_on, p_method, p_note) THEN
    RETURN latest.version;
  END IF;
  -- Nothing changed.
  IF latest.version = p_expected_version
     AND internal.payment_matches(p_settlement, latest.version, p_from, p_to, p_amount,
                                  p_settled_on, p_method, p_note) THEN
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
