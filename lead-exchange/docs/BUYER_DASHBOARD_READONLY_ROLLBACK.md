# Buyer dashboard stage 2 (read-only): rollback

Status: DOCUMENTATION ONLY. Tested only on local throwaway databases
(`lib/buyerDashboard.integration.test.ts`). Do not run against production without Fabien's
explicit approval.

## What the migration adds (20261203120000_buyer_transactions_view.sql)

- view `buyer_transactions`: each buyer's history, read live from `buyer_packages`,
  `lead_allocations`, `replacement_requests`, `deliveries`, `package_refunds` and `payments`

Nothing is stored. No table, column, trigger or row changes. Nothing on the dashboard writes,
spends or moves money.

## Hiding the dashboard without a rollback

Unset `BUYER_SESSION_SECRET` and redeploy: nobody can sign in, so nothing is shown. Or disable
individual buyer users from Admin → Buyer Dashboard Access.

## Rollback SQL (only with approval)

<!-- rollback-sql:start -->
```sql
DROP VIEW buyer_transactions;
```
<!-- rollback-sql:end -->

Safe at any time: nothing references the view, and dropping it loses no data. Revert the PR at the
same time so the History section doesn't query a missing view (it would show an error, nothing more).

## Re-applying

Run the migration file again.
