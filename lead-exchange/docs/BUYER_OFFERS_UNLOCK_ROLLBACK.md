# Buyer dashboard stage 3 (credit offers and unlock): rollback

Status: DOCUMENTATION ONLY. Tested only on local throwaway databases
(`lib/buyerOffers.integration.test.ts`). Do not run against production without Fabien's explicit
approval.

## What the migration adds (20261204100000_buyer_offers_unlock.sql)

- `buyers.dashboard_unlock_enabled` (default false: off for every buyer)
- `lead_allocations.offered_for_credit`, `offered_by`, `accepted_by_buyer_user_id`
- `lead_allocations_price_check` relaxed so an open credit offer may have no price or package yet
  (every existing row already satisfied it; a PURCHASED row still always has a price or package)
- function and trigger `lead_allocations_offer_rules` / `trg_lead_allocations_aa_offer_rules`

`lead_allocations_guard`, the release check and every other existing trigger are unchanged.

## Stopping offers without a rollback

Untick the buyer in Admin → Dashboard Offers. New offers to them are refused at once (by the app
and the database); open offers can be withdrawn on the same page. To stop everything, untick every
buyer, or unset `BUYER_SESSION_SECRET` so nobody can sign in.

## Rollback SQL (only with approval)

Switches the feature off, closes open offers, and removes the offer rules. Unlocked leads, the
credits they used and their deliveries stay exactly as they are: they are real, completed sales.
The columns and the relaxed check stay so that history remains valid.

<!-- rollback-sql:start -->
```sql
BEGIN;

UPDATE buyers SET dashboard_unlock_enabled = false WHERE dashboard_unlock_enabled;
UPDATE lead_allocations SET status = 'SUPERSEDED', decided_at = now()
 WHERE offered_for_credit AND status = 'OFFERED';

DROP TRIGGER trg_lead_allocations_aa_offer_rules ON lead_allocations;
DROP FUNCTION lead_allocations_offer_rules();

COMMIT;
```
<!-- rollback-sql:end -->

Revert the PR at the same time, so the dashboard no longer shows the Offers section.

## Re-applying

Recreate the function and trigger from the migration file (the `CREATE FUNCTION` and
`CREATE TRIGGER` statements only; the columns and check are still there).
