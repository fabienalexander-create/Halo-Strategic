-- Recording packages that were paid for before the credits ledger existed (prepared 2026-12-01 at
-- Fabien's request; not yet approved for production). Rollback: docs/PRE_LEDGER_PACKAGES_ROLLBACK.md.
--
-- Why: the agreed rule is "existing packages: no expiry; new packages: six months from payment
-- verification". The ledger sets expiry automatically on every package inserted, so a package that
-- was really paid before 26 November, but is only being entered now, would wrongly get an expiry.
-- Leads supplied against it outside the system (by email) also need to count against its credits.
--
-- What this adds:
--   * buyer_packages.recorded_as_pre_ledger  -- the package was paid and verified before the ledger
--   * buyer_packages.opening_leads_used      -- leads already supplied against it outside the system
--   * buyer_packages.pre_ledger_note         -- required explanation (e.g. "Tide 7 Nov, both leads
--                                               emailed 17 Nov")
-- Rules (enforced below):
--   * only a package whose verified_at is BEFORE the ledger went live (2026-11-26 06:46 UTC) can be
--     recorded this way, so it can never be used to give a new package no expiry;
--   * such a package has no expiry; its leads_used starts at opening_leads_used;
--   * the flag, the opening count and the note can never be changed afterwards;
--   * every other package behaves exactly as before.
-- Additive: no existing row changes (both new columns default to "not pre-ledger, 0 used").

ALTER TABLE buyer_packages
  ADD COLUMN recorded_as_pre_ledger BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN opening_leads_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN pre_ledger_note TEXT;

ALTER TABLE buyer_packages
  ADD CONSTRAINT buyer_packages_pre_ledger_check CHECK (
    opening_leads_used >= 0
    AND opening_leads_used <= leads_included
    AND (recorded_as_pre_ledger OR (opening_leads_used = 0 AND pre_ledger_note IS NULL))
    AND (NOT recorded_as_pre_ledger OR length(trim(coalesce(pre_ledger_note, ''))) > 0)
  );

-- Every rule from 20261126100000_credits_ledger.sql is kept; the INSERT branch gains the pre-ledger
-- case and the UPDATE branch locks the three new columns.
CREATE OR REPLACE FUNCTION buyer_packages_guard_leads_used() RETURNS trigger AS $$
DECLARE
  months INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.credits_restored := 0;
    NEW.credits_refunded := 0;
    IF NEW.recorded_as_pre_ledger THEN
      IF NEW.verified_at >= timestamptz '2026-11-26 06:46:00+00' THEN
        RAISE EXCEPTION 'only a package paid and verified before the credits ledger went live (26 November 2026) can be recorded as pre-ledger';
      END IF;
      NEW.leads_used := NEW.opening_leads_used;
      NEW.expires_at := NULL;   -- agreed: packages from before the ledger have no expiry
    ELSE
      NEW.leads_used := 0;
      NEW.opening_leads_used := 0;
      SELECT validity_months INTO months FROM package_definitions WHERE id = NEW.package_definition_id;
      NEW.expires_at := NEW.verified_at + make_interval(months => coalesce(months, 6));
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.leads_used IS DISTINCT FROM OLD.leads_used
     AND coalesce(current_setting('hlx.package_slot', true), 'off') <> 'on'
     AND coalesce(current_setting('hlx.credit_slot', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'leads_used is maintained automatically (package %)', OLD.id;
  END IF;
  IF NEW.credits_restored IS DISTINCT FROM OLD.credits_restored
     AND coalesce(current_setting('hlx.credit_slot', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'credits_restored is maintained automatically (package %)', OLD.id;
  END IF;
  IF NEW.credits_refunded IS DISTINCT FROM OLD.credits_refunded
     AND coalesce(current_setting('hlx.refund_slot', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'credits_refunded is maintained automatically (package %)', OLD.id;
  END IF;
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'package expiry is fixed when the package is recorded (package %)', OLD.id;
  END IF;
  IF (NEW.buyer_id, NEW.amount_paid, NEW.leads_included, NEW.currency, NEW.verified_at)
     IS DISTINCT FROM (OLD.buyer_id, OLD.amount_paid, OLD.leads_included, OLD.currency, OLD.verified_at) THEN
    RAISE EXCEPTION 'package % financial details cannot be changed once recorded', OLD.id;
  END IF;
  IF (NEW.recorded_as_pre_ledger, NEW.opening_leads_used, NEW.pre_ledger_note)
     IS DISTINCT FROM (OLD.recorded_as_pre_ledger, OLD.opening_leads_used, OLD.pre_ledger_note) THEN
    RAISE EXCEPTION 'how package % was recorded cannot be changed afterwards', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
