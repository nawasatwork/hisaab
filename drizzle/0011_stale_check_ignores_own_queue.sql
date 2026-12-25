-- The stale-suggestion check (ADR 0010) now allows the changes the device
-- had queued ahead of the payment (ADR 0012).
--
-- Offline, Ayesha adds an expense, opens Settle up (which already counts
-- that expense) and records a suggested payment. Her phone sends both in
-- order: the expense moves the group's seq, so the payment, based on the
-- older seq, was refused as stale because of her own change.
--
-- The device now also sends the changes it had queued when the suggestion
-- was worked out, as (record id, version) pairs. The payment is refused only
-- if a ledger event after p_based_on_seq is NOT one of them: someone else
-- changed the balances. Two people recording the same suggestion still get
-- one payment and one refusal.
--
-- The new parameters default to "nothing queued", so an online payment from
-- a suggestion works exactly as before. The signature changes: drop and
-- recreate.

DROP FUNCTION app.record_payment(uuid, uuid, uuid, uuid, bigint, date, text, text, bigint);
--> statement-breakpoint

CREATE FUNCTION app.record_payment(
  p_id uuid, p_group uuid, p_from uuid, p_to uuid, p_amount bigint, p_settled_on date,
  p_method text, p_note text, p_based_on_seq bigint DEFAULT NULL,
  p_expected_ids uuid[] DEFAULT '{}', p_expected_versions int[] DEFAULT '{}'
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
  IF cardinality(coalesce(p_expected_ids, '{}')) <> cardinality(coalesce(p_expected_versions, '{}'))
     OR cardinality(coalesce(p_expected_ids, '{}')) > 200 THEN
    RAISE EXCEPTION 'expected changes don''t line up' USING ERRCODE = 'HA422';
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
    -- Writers in a group queue on this row, so the check and the write are atomic.
    PERFORM 1 FROM internal.group_counters c WHERE c.group_id = p_group FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM public.ledger_events e
      WHERE e.group_id = p_group AND e.seq > p_based_on_seq
        AND NOT EXISTS (
          SELECT 1 FROM unnest(coalesce(p_expected_ids, '{}'), coalesce(p_expected_versions, '{}'))
            AS x (id, version)
          WHERE x.id = coalesce(e.expense_id, e.settlement_id) AND x.version = e.version
        )
    ) THEN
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

REVOKE ALL ON FUNCTION app.record_payment(uuid, uuid, uuid, uuid, bigint, date, text, text, bigint, uuid[], int[])
  FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_payment(uuid, uuid, uuid, uuid, bigint, date, text, text, bigint, uuid[], int[])
  TO hisaab_app;
