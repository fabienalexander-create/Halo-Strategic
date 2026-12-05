-- Buyer history: date "credit spent" by when the credit was actually spent (Fabien, 2026-12-05).
-- Found by the Stage 3 production test: an unlock showed the time the offer was made (13:02)
-- instead of when the buyer unlocked it (13:42). Only the displayed time changes: no row, credit
-- or balance changes, and the view keeps exactly the same columns.
--
-- Rollback: re-run the CREATE VIEW body of 20261203120000_buyer_transactions_view.sql as
-- CREATE OR REPLACE VIEW (i.e. use la.created_at again for CREDIT_SPENT).

CREATE OR REPLACE VIEW buyer_transactions AS
-- A credit package bought (and verified in Tide).
SELECT bp.buyer_id,
       bp.paid_at AS occurred_at,
       'PACKAGE_PURCHASED'::text AS kind,
       bp.id AS buyer_package_id,
       NULL::integer AS lead_allocation_id,
       bp.leads_included AS credits,
       bp.amount_paid AS amount,
       bp.currency,
       bp.transaction_reference AS reference
  FROM buyer_packages bp
UNION ALL
-- Credits already used before the package was recorded (pre-ledger packages only).
SELECT bp.buyer_id, bp.verified_at, 'CREDITS_USED_BEFORE_RECORDING', bp.id, NULL,
       -bp.opening_leads_used, NULL, bp.currency, NULL
  FROM buyer_packages bp
 WHERE bp.recorded_as_pre_ledger AND bp.opening_leads_used > 0
UNION ALL
-- One credit spent per allocation made with a package, dated when it was decided (a dashboard
-- unlock or an admin allocation), not when an offer was first made. The guard deducts exactly one credit when
-- a package is attached and never lets the package change afterwards.
SELECT la.buyer_id, coalesce(la.decided_at, la.created_at), 'CREDIT_SPENT', la.package_id, la.id,
       -1, NULL, bp.currency, NULL
  FROM lead_allocations la JOIN buyer_packages bp ON bp.id = la.package_id
UNION ALL
-- A credit given back after an approved problem report.
SELECT bp.buyer_id, rr.resolved_at, 'CREDIT_RESTORED', bp.id, la.id,
       1, NULL, bp.currency, NULL
  FROM replacement_requests rr
  JOIN deliveries d ON d.id = rr.delivery_id
  JOIN lead_allocations la ON la.id = d.lead_allocation_id
  JOIN buyer_packages bp ON bp.id = la.package_id
 WHERE rr.resolution = 'CREDIT_RESTORED'
UNION ALL
-- Unused credits refunded in money.
SELECT bp.buyer_id, pr.refunded_at, 'CREDITS_REFUNDED', bp.id, NULL,
       -pr.credits_refunded, pr.amount, pr.currency, pr.transaction_reference
  FROM package_refunds pr JOIN buyer_packages bp ON bp.id = pr.buyer_package_id
UNION ALL
-- A pay-per-lead payment received and verified.
SELECT la.buyer_id, coalesce(p.verified_at, p.created_at), 'LEAD_PAYMENT', NULL, la.id,
       NULL, coalesce(p.amount_received, p.expected_amount), p.currency, p.payment_reference
  FROM payments p JOIN lead_allocations la ON la.id = p.lead_allocation_id
 WHERE p.status IN ('PAID', 'SETTLED')
UNION ALL
-- A pay-per-lead payment refunded after an approved problem report.
SELECT la.buyer_id, rr.refunded_at, 'LEAD_PAYMENT_REFUNDED', NULL, la.id,
       NULL, rr.refund_amount, 'GBP', rr.refund_transaction_reference
  FROM replacement_requests rr
  JOIN deliveries d ON d.id = rr.delivery_id
  JOIN lead_allocations la ON la.id = d.lead_allocation_id
 WHERE rr.resolution = 'REFUNDED';
