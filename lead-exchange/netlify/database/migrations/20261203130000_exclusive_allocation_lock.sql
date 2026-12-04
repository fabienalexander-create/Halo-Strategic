-- Exclusive allocations: close the shared-next-to-exclusive gap (prepared 2026-12-03, NOT approved
-- for production). Found while building dashboard offers: lead_allocations_guard refuses an
-- EXCLUSIVE_WINDOW allocation when any other live allocation exists, but nothing refused the
-- reverse, a SHARED allocation added while another buyer holds the lead exclusively. Both buyers
-- would then receive a lead one of them was promised exclusively.
--
-- Additive: one function and one trigger. lead_allocations_guard and every other trigger are
-- unchanged, and no existing row is touched: the rule is checked only when an allocation becomes
-- live (inserted live, or moved into a live status, or its type changed while live), so existing
-- rows, including any that already conflict, are left exactly as they are.
--
-- Atomicity: before checking, the trigger locks the lead's row. Every allocation becoming live for
-- the same lead therefore runs one at a time, so two concurrent requests (an exclusive one and a
-- shared one, or two exclusive ones) can never both see "nothing live" and both succeed. The
-- admin allocate route already takes the same lock first, so it never waits on itself.
--
-- An OFFERED allocation whose reservation has expired is not treated as holding the lead.
--
-- Must be applied before 20261204100000_buyer_offers_unlock.sql (dashboard stage 3) if both ship.
--
-- Rollback (safe at any time):
--   DROP TRIGGER trg_lead_allocations_a_exclusive_lock ON lead_allocations;
--   DROP FUNCTION lead_allocations_exclusive_lock();

CREATE FUNCTION lead_allocations_exclusive_lock() RETURNS trigger AS $$
BEGIN
  IF NEW.status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
     AND (TG_OP = 'INSERT'
          OR OLD.status NOT IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
          OR NEW.allocation_type IS DISTINCT FROM OLD.allocation_type) THEN
    -- Serialise every allocation becoming live for this lead.
    PERFORM 1 FROM leads WHERE id = NEW.lead_id FOR UPDATE;

    IF NEW.allocation_type = 'SHARED' AND EXISTS (
      SELECT 1 FROM lead_allocations
       WHERE lead_id = NEW.lead_id
         AND id IS DISTINCT FROM NEW.id
         AND allocation_type = 'EXCLUSIVE_WINDOW'
         AND status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
         AND NOT (status = 'OFFERED' AND reservation_expires_at IS NOT NULL AND reservation_expires_at <= now())
    ) THEN
      RAISE EXCEPTION 'lead % is held exclusively by another buyer; it cannot also be shared (allocation %)', NEW.lead_id, NEW.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Named to run before trg_lead_allocations_guard (triggers fire in name order), so the lead row is
-- locked before the guard's own exclusivity check reads other allocations.
CREATE TRIGGER trg_lead_allocations_a_exclusive_lock
  BEFORE INSERT OR UPDATE ON lead_allocations
  FOR EACH ROW EXECUTE FUNCTION lead_allocations_exclusive_lock();
