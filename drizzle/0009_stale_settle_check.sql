-- Recording a settle-up suggestion refuses if the ledger moved on (ADR 0010,
-- "Stale suggestions"). Two people tapping Record on the same suggestion at
-- once used to create two payments; now the second is told the balances
-- changed and sees fresh suggestions.
--
-- The client sends the seq of the last ledger event its suggestions were
-- worked out from. Before writing, record_payment locks the group's counter
-- row (the same row every ledger write upserts) and compares. Writers in one
-- group already queue on that row, so the check and the write are atomic: a
-- concurrent payment either committed first (seq moved, refuse) or waits.
--
-- p_based_on_seq is NULL for payments not started from a suggestion ("Record
-- a different payment"), which skip the check. The signature changes, so drop
-- and recreate.

DROP FUNCTION app.record_payment(uuid, uuid, uuid, uuid, bigint, date, text, text);
--> statement-breakpoint

CREATE FUNCTION app.record_payment(
  p_id uuid, p_group uuid, p_from uuid, p_to uuid, p_amount bigint, p_settled_on date,
  p_method text, p_note text, p_based_on_seq bigint DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  me public.group_members := internal.require_member(p_group);
  inserted uuid;
  current_seq bigint;
BEGIN
  IF p_id IS NULL THEN
    RAISE EXCEPTION 'a payment needs an id' USING ERRCODE = 'HA422';
  END IF;
  INSERT INTO public.settlements (id, group_id) VALUES (p_id, p_group)
  ON CONFLICT (id) DO NOTHING
  RETURNING id INTO inserted;
  IF inserted IS NULL THEN
    -- A retry of a payment that was recorded: its own event moved the seq,
    -- so this answer comes before the staleness check.
    IF EXISTS (SELECT 1 FROM public.settlements s WHERE s.id = p_id AND s.group_id = p_group)
       AND internal.payment_matches(p_id, 1, p_from, p_to, p_amount, p_settled_on,
                                    p_method, p_note) THEN
      RETURN p_id;
    END IF;
    RAISE EXCEPTION 'that payment id is already used for a different payment'
      USING ERRCODE = 'HA409';
  END IF;

  IF p_based_on_seq IS NOT NULL THEN
    SELECT c.last_seq INTO current_seq
    FROM internal.group_counters c WHERE c.group_id = p_group
    FOR UPDATE;
    IF coalesce(current_seq, 0) <> p_based_on_seq THEN
      RAISE EXCEPTION 'the balances changed since these suggestions were worked out'
        USING ERRCODE = 'HA412';
    END IF;
  END IF;

  PERFORM internal.write_payment(p_id, 1, p_group, me.id, 'settlement.recorded',
    p_from, p_to, p_amount, p_settled_on, p_method, p_note, '{}');
  RETURN p_id;
END
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.record_payment(uuid, uuid, uuid, uuid, bigint, date, text, text, bigint)
  FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_payment(uuid, uuid, uuid, uuid, bigint, date, text, text, bigint)
  TO hisaab_app;
