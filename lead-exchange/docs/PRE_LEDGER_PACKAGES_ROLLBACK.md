# Pre-ledger packages: rollback

Status: DOCUMENTATION ONLY. Tested only on local throwaway databases
(`lib/preLedgerPackages.integration.test.ts`, before and after real use). Do not run against
production without Fabien's explicit approval.

## What the migration adds (20261201120000_pre_ledger_packages.sql)

- `buyer_packages.recorded_as_pre_ledger`, `opening_leads_used`, `pre_ledger_note`
- check constraint `buyer_packages_pre_ledger_check`
- `buyer_packages_guard_leads_used` replaced: every earlier rule kept; pre-ledger packages (verified
  before 2026-11-26 06:46 UTC) get no expiry and start with `leads_used = opening_leads_used`; the
  three new columns are locked after insert.

No existing row changes.

## When rollback is safe

At any time. Pre-ledger packages already recorded keep their (NULL) expiry and their `leads_used`,
which already includes the leads supplied before recording, so no credit becomes spendable that
wasn't before. What is lost is only the label and the note, which are copied to a backup table
first. After rollback, the verification script's check 1 must be read with the backup table's
`opening_leads_used` added back in.

## Rollback SQL (one transaction, only with approval)

<!-- rollback-sql:start -->
```sql
BEGIN;

CREATE TABLE pre_ledger_packages_backup AS
  SELECT id, recorded_as_pre_ledger, opening_leads_used, pre_ledger_note, verified_at, expires_at, leads_used
    FROM buyer_packages WHERE recorded_as_pre_ledger;

CREATE OR REPLACE FUNCTION buyer_packages_guard_leads_used() RETURNS trigger AS $$
DECLARE
  months INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.leads_used := 0;
    NEW.credits_restored := 0;
    NEW.credits_refunded := 0;
    SELECT validity_months INTO months FROM package_definitions WHERE id = NEW.package_definition_id;
    NEW.expires_at := NEW.verified_at + make_interval(months => coalesce(months, 6));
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
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE buyer_packages DROP CONSTRAINT buyer_packages_pre_ledger_check;
ALTER TABLE buyer_packages
  DROP COLUMN recorded_as_pre_ledger,
  DROP COLUMN opening_leads_used,
  DROP COLUMN pre_ledger_note;

COMMIT;
```
<!-- rollback-sql:end -->

After rollback, deploy the previous application build (the package route and Credits page read
the dropped columns), remove the migration file, and remove its entry from Netlify DB's
migrations record.
