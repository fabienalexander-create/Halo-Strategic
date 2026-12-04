-- Lead Exchange: production verification of the credits ledger and booked appointments.
-- READ ONLY. Every statement below is a SELECT; nothing is written, locked or changed.
-- This version expects the pre-ledger packages migration (20261201120000_pre_ledger_packages.sql).
-- Before that migration is applied, use the version on the lx-production-verification branch.
-- Run each query in the Netlify DB console for the halo-lead-exchange production database
-- and paste the results back.
--
-- QUERY 1: integrity checks. One row per check. Every row should say PASS.
-- "problems" lists the ids of any rows that break the rule (empty when PASS).

WITH
ledger_live AS (SELECT timestamptz '2026-11-26 06:46:00+00' AS at),   -- credits ledger went live (deploy 6b07d51d)
pkg_alloc AS (
  SELECT package_id, count(*) AS allocations FROM lead_allocations WHERE package_id IS NOT NULL GROUP BY package_id
),
pkg_restored AS (
  SELECT la.package_id, count(*) AS restored
    FROM replacement_requests r
    JOIN deliveries d ON d.id = r.delivery_id
    JOIN lead_allocations la ON la.id = d.lead_allocation_id
   WHERE r.resolution = 'CREDIT_RESTORED'
   GROUP BY la.package_id
),
pkg_refunded AS (
  SELECT buyer_package_id, sum(credits_refunded) AS refunded FROM package_refunds GROUP BY buyer_package_id
),
checks AS (
  -- 1. Credits used = leads supplied before recording (pre-ledger packages only) + package
  --    allocations made - credits restored by replacements.
  SELECT 1 AS n, 'Credits used match the allocations made against each package' AS check_name,
         string_agg(bp.id::text, ', ') AS problems
    FROM buyer_packages bp
    LEFT JOIN pkg_alloc a ON a.package_id = bp.id
    LEFT JOIN pkg_restored r ON r.package_id = bp.id
   WHERE bp.leads_used <> bp.opening_leads_used + coalesce(a.allocations, 0) - coalesce(r.restored, 0)
  UNION ALL
  -- 2. credits_restored counter = replacement requests resolved as CREDIT_RESTORED.
  SELECT 2, 'Restored-credit counter matches the replacement records',
         string_agg(bp.id::text, ', ')
    FROM buyer_packages bp LEFT JOIN pkg_restored r ON r.package_id = bp.id
   WHERE bp.credits_restored <> coalesce(r.restored, 0)
  UNION ALL
  -- 3. credits_refunded counter = credits in the refund records.
  SELECT 3, 'Refunded-credit counter matches the refund records',
         string_agg(bp.id::text, ', ')
    FROM buyer_packages bp LEFT JOIN pkg_refunded f ON f.buyer_package_id = bp.id
   WHERE bp.credits_refunded <> coalesce(f.refunded, 0)
  UNION ALL
  -- 4. No package is overspent.
  SELECT 4, 'No package has spent or refunded more credits than it includes',
         string_agg(id::text, ', ')
    FROM buyer_packages WHERE leads_used + credits_refunded > leads_included OR leads_used < 0
  UNION ALL
  -- 5. Packages from before the ledger keep no expiry (as agreed).
  SELECT 5, 'Packages recorded before 26 Nov have no expiry',
         string_agg(bp.id::text, ', ')
    FROM buyer_packages bp, ledger_live
   WHERE bp.created_at < ledger_live.at AND bp.expires_at IS NOT NULL
  UNION ALL
  -- 6. Packages from the ledger on expire six months (or the definition's validity) after verification.
  SELECT 6, 'Packages recorded since 26 Nov expire 6 months after verification',
         string_agg(bp.id::text, ', ')
    FROM buyer_packages bp
    LEFT JOIN package_definitions pd ON pd.id = bp.package_definition_id, ledger_live
   WHERE bp.created_at >= ledger_live.at AND NOT bp.recorded_as_pre_ledger
     AND bp.expires_at IS DISTINCT FROM bp.verified_at + make_interval(months => coalesce(pd.validity_months, 6))
  UNION ALL
  -- 6b. Packages recorded as pre-ledger were verified before the ledger and have no expiry.
  SELECT 16, 'Pre-ledger packages were paid before 26 Nov and have no expiry',
         string_agg(bp.id::text, ', ')
    FROM buyer_packages bp, ledger_live
   WHERE bp.recorded_as_pre_ledger AND (bp.verified_at >= ledger_live.at OR bp.expires_at IS NOT NULL)
  UNION ALL
  -- 7. No credit was spent on or after a package's expiry.
  SELECT 7, 'No allocation used a package after it expired',
         string_agg(la.id::text, ', ')
    FROM lead_allocations la JOIN buyer_packages bp ON bp.id = la.package_id
   WHERE bp.expires_at IS NOT NULL AND la.created_at >= bp.expires_at
  UNION ALL
  -- 8. Refund Due amount = unused credits at the package's own price per credit.
  SELECT 8, 'Refund Due amounts equal unused credits x price per credit',
         string_agg(pb.buyer_package_id::text, ', ')
    FROM package_balances pb
   WHERE pb.balance_status = 'REFUND_DUE'
     AND pb.refund_due_amount IS DISTINCT FROM round(pb.amount_paid * pb.credits_remaining / pb.leads_included, 2)
  UNION ALL
  -- 9. Every recorded unused-credit refund was at the package price per credit.
  SELECT 9, 'Every unused-credit refund was at the package price per credit',
         string_agg(f.id::text, ', ')
    FROM package_refunds f JOIN buyer_packages bp ON bp.id = f.buyer_package_id
   WHERE round(f.amount, 2) <> round(bp.amount_paid * f.credits_refunded / bp.leads_included, 2)
  UNION ALL
  -- 10. A delivered lead has had its credit restored at most once.
  SELECT 10, 'No lead has had its credit restored more than once',
         string_agg(lead_allocation_id::text, ', ')
    FROM (SELECT d.lead_allocation_id
            FROM replacement_requests r JOIN deliveries d ON d.id = r.delivery_id
           WHERE r.resolution IS NOT NULL
           GROUP BY d.lead_allocation_id HAVING count(*) > 1) x
  UNION ALL
  -- 11. At most one open (unresolved) claim per delivered lead.
  SELECT 11, 'No lead has two open replacement claims',
         string_agg(delivery_id::text, ', ')
    FROM (SELECT delivery_id FROM replacement_requests
           WHERE status IN ('PENDING_ADMIN_REVIEW', 'APPROVED') AND resolution IS NULL
           GROUP BY delivery_id HAVING count(*) > 1) x
  UNION ALL
  -- 12. Free replacement leads: price 0 and never a payment.
  SELECT 12, 'Free replacement leads have no price and no payment',
         string_agg(la.id::text, ', ')
    FROM lead_allocations la
   WHERE la.replacement_request_id IS NOT NULL
     AND (la.agreed_price IS DISTINCT FROM 0 OR la.package_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM payments p WHERE p.lead_allocation_id = la.id))
  UNION ALL
  -- 13. A package-covered allocation never also has a payment.
  SELECT 13, 'Package-covered leads were never also charged',
         string_agg(la.id::text, ', ')
    FROM lead_allocations la
   WHERE la.package_id IS NOT NULL AND EXISTS (SELECT 1 FROM payments p WHERE p.lead_allocation_id = la.id)
  UNION ALL
  -- 14. Every delivered pay-per-lead allocation had a verified payment first.
  SELECT 14, 'Every delivered pay-per-lead lead was paid and verified',
         string_agg(la.id::text, ', ')
    FROM lead_allocations la
   WHERE la.package_id IS NULL AND la.replacement_request_id IS NULL
     AND EXISTS (SELECT 1 FROM deliveries d WHERE d.lead_allocation_id = la.id)
     AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.lead_allocation_id = la.id AND p.status IN ('PAID', 'SETTLED'))
  UNION ALL
  -- 15. Booked appointments (if any): one buyer only, and the appointment is recorded.
  SELECT 15, 'Booked appointments: exclusive and recorded',
         string_agg(la.id::text, ', ')
    FROM lead_allocations la JOIN leads l ON l.id = la.lead_id
   WHERE l.lead_type = 'BOOKED_APPOINTMENT'
     AND (la.allocation_type <> 'EXCLUSIVE_WINDOW'
          OR NOT EXISTS (SELECT 1 FROM lead_appointments ap WHERE ap.lead_allocation_id = la.id))
)
SELECT n AS "#", check_name AS "check",
       CASE WHEN problems IS NULL THEN 'PASS' ELSE 'CHECK' END AS result,
       coalesce(problems, '') AS problems
  FROM checks ORDER BY n;


-- QUERY 2: the financial position per package. Compare this with Admin > Credits & Replacements:
-- each package should show the same remaining credits, status and Refund Due amount.

SELECT b.company_name, pb.buyer_package_id AS package, pb.lead_type, pb.amount_paid, pb.leads_included,
       pb.leads_used AS used, pb.credits_restored AS restored, pb.credits_refunded AS refunded,
       pb.credits_remaining AS remaining, pb.price_per_credit, pb.balance_status AS status,
       pb.refund_due_amount AS refund_due, to_char(pb.expires_at, 'YYYY-MM-DD') AS expires,
       bp.recorded_as_pre_ledger AS pre_ledger, bp.opening_leads_used AS supplied_before_recording
  FROM package_balances pb JOIN buyers b ON b.id = pb.buyer_id
  JOIN buyer_packages bp ON bp.id = pb.buyer_package_id
 ORDER BY b.company_name, pb.buyer_package_id;


-- QUERY 3: overall counts, for the record.

SELECT
  (SELECT count(*) FROM buyers WHERE application_status = 'ACTIVE')                         AS active_buyers,
  (SELECT count(*) FROM buyer_packages)                                                     AS packages,
  (SELECT count(*) FROM buyer_packages WHERE expires_at IS NULL)                            AS packages_no_expiry,
  (SELECT count(*) FROM lead_allocations)                                                   AS allocations,
  (SELECT count(*) FROM payments WHERE status IN ('PAID', 'SETTLED'))                       AS verified_payments,
  (SELECT count(*) FROM deliveries)                                                         AS deliveries,
  (SELECT count(*) FROM replacement_requests)                                               AS replacement_requests,
  (SELECT count(*) FROM replacement_requests WHERE resolution = 'CREDIT_RESTORED')          AS credits_restored,
  (SELECT count(*) FROM package_refunds)                                                    AS refunds_recorded,
  (SELECT count(*) FROM leads WHERE lead_type = 'BOOKED_APPOINTMENT')                        AS appointment_leads,
  (SELECT count(*) FROM lead_appointments)                                                  AS appointments;
