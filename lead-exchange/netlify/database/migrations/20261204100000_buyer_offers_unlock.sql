-- Buyer dashboard, stage 3: offer a lead to a buyer, who unlocks it with a credit (prepared
-- 2026-12-03, NOT approved for production). Additive: three columns, one relaxed check (existing
-- rows already satisfy it) and one new trigger. lead_allocations_guard, the release check and
-- every other existing trigger are untouched, so every money rule they enforce still applies:
-- spending a credit is still the guard deducting one when a package is attached, and release is
-- still the deliveries trigger calling allocation_release_check.
--
-- What it allows: Fabien offers a VERIFIED_ENQUIRY lead to a buyer he has switched on for this
-- (buyers.dashboard_unlock_enabled), with a homeowner confirmation naming that buyer, open for a
-- fixed time. The offer is an OFFERED allocation with no price and no package
-- (offered_for_credit). The buyer then either unlocks it (one transaction: a package is attached,
-- status becomes PURCHASED, a delivery is recorded) or declines it. Pay-per-lead and booked
-- appointments keep the existing admin flow.
--
-- Rollback (only once no credit offers exist, see docs/BUYER_OFFERS_UNLOCK_ROLLBACK.md).

ALTER TABLE buyers
  ADD COLUMN dashboard_unlock_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE lead_allocations
  ADD COLUMN offered_for_credit BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN offered_by TEXT,
  ADD COLUMN accepted_by_buyer_user_id INTEGER REFERENCES buyer_users(id);

-- A credit offer has neither a price nor a package until it is unlocked; once PURCHASED it always
-- has a package (enforced below). Every existing row satisfies the new check unchanged.
ALTER TABLE lead_allocations DROP CONSTRAINT lead_allocations_price_check;
ALTER TABLE lead_allocations ADD CONSTRAINT lead_allocations_price_check
  CHECK (pre_pay_to_unlock OR agreed_price IS NOT NULL OR package_id IS NOT NULL
         OR (offered_for_credit AND status IN ('OFFERED', 'DECLINED', 'EXPIRED', 'SUPERSEDED')));

CREATE FUNCTION lead_allocations_offer_rules() RETURNS trigger AS $$
DECLARE
  b RECORD;
  lead_kind TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Offers past their time stop counting as live for this lead, so they never block a new
    -- allocation (the guard's exclusivity check runs after this trigger).
    UPDATE lead_allocations SET status = 'EXPIRED', decided_at = now()
     WHERE lead_id = NEW.lead_id AND status = 'OFFERED'
       AND reservation_expires_at IS NOT NULL AND reservation_expires_at <= now();

    IF NEW.offered_for_credit THEN
      IF NEW.status <> 'OFFERED' OR NEW.package_id IS NOT NULL OR NEW.agreed_price IS NOT NULL OR NEW.pre_pay_to_unlock THEN
        RAISE EXCEPTION 'a credit offer starts as OFFERED with no price and no package';
      END IF;
      IF NEW.reservation_expires_at IS NULL OR NEW.reservation_expires_at <= now()
         OR NEW.reservation_expires_at > now() + interval '7 days' THEN
        RAISE EXCEPTION 'a credit offer needs an expiry in the future (at most 7 days)';
      END IF;
      IF NEW.offered_by IS NULL OR length(trim(NEW.offered_by)) = 0 THEN
        RAISE EXCEPTION 'a credit offer must record who made it';
      END IF;
      SELECT application_status, dashboard_unlock_enabled INTO b FROM buyers WHERE id = NEW.buyer_id;
      IF b.application_status <> 'ACTIVE' OR NOT b.dashboard_unlock_enabled THEN
        RAISE EXCEPTION 'buyer % is not switched on for dashboard offers', NEW.buyer_id;
      END IF;
      SELECT lead_type INTO lead_kind FROM leads WHERE id = NEW.lead_id;
      IF lead_kind IS DISTINCT FROM 'VERIFIED_ENQUIRY' THEN
        RAISE EXCEPTION 'only verified enquiries can be offered for a credit (lead % is %)', NEW.lead_id, lead_kind;
      END IF;
    END IF;
    IF NEW.accepted_by_buyer_user_id IS NOT NULL THEN
      RAISE EXCEPTION 'an allocation cannot be created already accepted by a buyer user';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.offered_for_credit IS DISTINCT FROM OLD.offered_for_credit OR NEW.offered_by IS DISTINCT FROM OLD.offered_by THEN
    RAISE EXCEPTION 'offer details cannot be changed (allocation %)', OLD.id;
  END IF;
  IF OLD.accepted_by_buyer_user_id IS NOT NULL AND NEW.accepted_by_buyer_user_id IS DISTINCT FROM OLD.accepted_by_buyer_user_id THEN
    RAISE EXCEPTION 'who accepted an offer cannot be changed (allocation %)', OLD.id;
  END IF;
  IF NEW.accepted_by_buyer_user_id IS NOT NULL AND OLD.accepted_by_buyer_user_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM buyer_users WHERE id = NEW.accepted_by_buyer_user_id AND buyer_id = NEW.buyer_id AND disabled_at IS NULL) THEN
    RAISE EXCEPTION 'buyer user % cannot accept an offer for buyer %', NEW.accepted_by_buyer_user_id, NEW.buyer_id;
  END IF;

  -- No offer can be taken up after its time, even by a request already in flight.
  IF OLD.status = 'OFFERED' AND NEW.status IN ('ACCEPTED', 'PURCHASED')
     AND OLD.reservation_expires_at IS NOT NULL AND now() >= OLD.reservation_expires_at THEN
    RAISE EXCEPTION 'offer % expired at %', OLD.id, OLD.reservation_expires_at;
  END IF;

  IF OLD.offered_for_credit AND NEW.status IS DISTINCT FROM OLD.status AND OLD.status = 'OFFERED' THEN
    IF NEW.status NOT IN ('PURCHASED', 'DECLINED', 'EXPIRED', 'SUPERSEDED') THEN
      RAISE EXCEPTION 'a credit offer can only be unlocked, declined, expired or withdrawn (allocation %)', OLD.id;
    END IF;
    -- A credit offer is only ever unlocked with a credit, by one of the buyer's own users.
    IF NEW.status = 'PURCHASED' AND (NEW.package_id IS NULL OR NEW.agreed_price IS NOT NULL OR NEW.accepted_by_buyer_user_id IS NULL) THEN
      RAISE EXCEPTION 'a credit offer is unlocked with a credit by a buyer user (allocation %)', OLD.id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Named to run before trg_lead_allocations_guard (triggers fire in name order), so stale offers
-- are expired before the guard checks exclusivity.
CREATE TRIGGER trg_lead_allocations_aa_offer_rules
  BEFORE INSERT OR UPDATE ON lead_allocations
  FOR EACH ROW EXECUTE FUNCTION lead_allocations_offer_rules();
