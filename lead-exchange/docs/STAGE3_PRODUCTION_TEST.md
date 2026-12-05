# Stage 3 production test: credit offers, unlock and decline (test buyer only)

**Status:** prepared, not executed. Running it creates permanent production records (one £0 package, two test leads, two homeowner-agreement records, two allocations, one delivery). Fabien must confirm execution separately before step 1.

**Who runs it:** Claude Browser, signed in to Admin as the owner, plus the test buyer's account at `/leads-exchange/account`. Claude Code checks the evidence.

**Scope:** test buyer `HLX-BYR-000004` ("TEST - Claude Code Verification (ignore)", buyer id 4) and its user `fabien+claudeverification@halostrategic.com`. No real buyer, no real homeowner, no money.

**Rehearsed already:** `lib/buyerOffers.integration.test.ts`, "production dress rehearsal", runs these exact steps through the same routes against a real Postgres database and passes.

**Prerequisite:** the £0 package fix (PR `lx-allow-zero-test-package`) is merged and deployed. Before it, Admin refuses an amount of 0.

---

## What this test will and will not send

| Message | Sent? | To |
|---|---|---|
| "Lead unlocked" email with the lead's details | Yes, at step 4 | The test buyer's contact email (checked in pre-flight to be Fabien's) |
| Internal copy of the release | Yes, at step 4 | Fabien |
| Homeowner "you've been matched" email | **No.** A manually entered lead carries no contact consent, so the email is skipped | n/a |
| SMS | **No.** No mobile number is entered, and SMS only follows website enquiries | n/a |
| Google Sheets lead sync | **No.** Manual leads are not synced | n/a |
| Sign-in link email | Yes, when signing the test buyer in | Test buyer user |

## Pre-flight (read only, change nothing)

| # | Check | Expected | Result |
|---|---|---|---|
| P1 | Admin → Buyer Applications → HLX-BYR-000004 | ACTIVE. Note its **category** and **contact email**. Contact email must be a Fabien address. | |
| P2 | Admin → Credits: packages for HLX-BYR-000004 | **None.** If any exist, stop: the unlock would draw from it. | |
| P3 | Admin → Dashboard Offers: which buyers are switched on | **None.** | |
| P4 | Admin → Buyer Users: test user | Active (not disabled). | |
| P5 | Netlify deploy for the £0 fix | Published. | |

Stop if any check fails, and report it.

## Steps

Use these exact values so every record is obviously a test.

**1. Record the £0 test package.** Admin → Credits → Record a package.
- Buyer: HLX-BYR-000004. Lead type: Verified enquiry. Amount paid: `0`. Leads included: `1`.
- Tide transaction reference: `TEST-NOT-A-PAYMENT-HLX-BYR-000004-001`. Date paid: today. Leave the pre-ledger box unticked.
- Expect: package listed with 1 credit remaining, £0.

**2. Switch Stage 3 on for the test buyer only.** Admin → Dashboard Offers → "Buyers switched on" → tick HLX-BYR-000004.
- Expect: only that buyer ticked.

**3. Create test lead 1, record agreement, offer it.** Admin → Leads → Add lead.
- Industry: the test buyer's category from P1. Lead type: Verified enquiry. Source: `Stage 3 test`.
- Homeowner name: `TEST LEAD 1 - Claude verification - DO NOT ALLOCATE`. Email: `fabien+lxtestlead1@halostrategic.com`. Phone: leave blank. Postcode: `ZZ99 9ZZ`. Property type: `Test`. Service required: `Stage 3 verification only`.
- On lead 1, record the homeowner's agreement: Buyer being named = HLX-BYR-000004; Named business = `TEST - Claude Code Verification (ignore)`; Homeowner's response = `TEST - no real homeowner`; Call notes = `Internal Stage 3 verification. No homeowner exists.` Do **not** use the Allocate button.
- Admin → Dashboard Offers → Lead ID (the number in HLX-LEAD-…) = lead 1, Buyer = HLX-BYR-000004 → "Offer for 1 credit".
- Expect: offer listed, open for 24 hours.

**4. Unlock it as the buyer.** Sign in at `/leads-exchange/account` as the test user.
- Expect before: "Enquiry credits available" shows 1; the offer shows a preview with **no** name, email or postcode.
- Click "Unlock for 1 credit" and confirm.
- Expect after: credits 0; lead 1 under "Your leads" with name `TEST LEAD 1 …`, email `fabien+lxtestlead1@…`, postcode `ZZ99 9ZZ`; "Lead unlocked" email arrives at the contact email from P1; internal copy arrives for Fabien; **no** email to `fabien+lxtestlead1@…`.

**5. Create test lead 2, record agreement, offer it, decline it.** Same as step 3 with `TEST LEAD 2 …` and `fabien+lxtestlead2@halostrategic.com`. As the buyer, click "Not for us".
- Expect: offer gone; credits still 0; lead 2 **not** under "Your leads"; no email for lead 2.

**6. Confirm nothing was spent on the decline.** Admin → Credits: package `TEST-NOT-A-PAYMENT-…-001` shows 1 included, 1 used, 0 remaining. Admin → Dashboard Offers history: lead 1 unlocked, lead 2 declined.

**7. Switch Stage 3 off.** Admin → Dashboard Offers → untick HLX-BYR-000004. Expect none ticked. Sign the test buyer out.

**8. Reconcile.** Run the read-only queries below (Netlify → Database → SQL console). Replace `<pkg>`, `<lead1>`, `<lead2>` with the ids from the screens.

```sql
-- A. Package balance: expect leads_included 1, leads_used 1, credits_remaining 0, amount_paid 0
SELECT buyer_package_id, amount_paid, leads_included, leads_used, credits_remaining
  FROM package_balances WHERE buyer_id = 4;

-- B. Allocations: expect lead1 PURCHASED with package_id = <pkg>; lead2 DECLINED with package_id NULL
SELECT id, lead_id, status, offered_for_credit, package_id, accepted_by_buyer_user_id, decided_at
  FROM lead_allocations WHERE buyer_id = 4 ORDER BY id;

-- C. Buyer history: expect PACKAGE_PURCHASED (+1, £0) and CREDIT_SPENT (-1); credits sum to 0
SELECT kind, credits, amount, reference FROM buyer_transactions WHERE buyer_id = 4 ORDER BY occurred_at;

-- D. Exactly one delivery, for lead 1
SELECT d.id, d.lead_allocation_id, d.delivery_method, d.status
  FROM deliveries d JOIN lead_allocations a ON a.id = d.lead_allocation_id WHERE a.buyer_id = 4;

-- E. Audit trail: expect BUYER_PACKAGE_RECORDED, BUYER_DASHBOARD_UNLOCK_SET (on, then off),
--    CREDIT_OFFER_MADE x2, CREDIT_OFFER_UNLOCKED, CREDIT_OFFER_DECLINED
SELECT created_at, actor, action, entity_type, entity_id FROM audit_log
 WHERE created_at > now() - interval '1 day'
   AND ((entity_type = 'buyer' AND entity_id = 4)
        OR action IN ('BUYER_PACKAGE_RECORDED', 'CREDIT_OFFER_MADE', 'CREDIT_OFFER_UNLOCKED', 'CREDIT_OFFER_DECLINED'))
 ORDER BY created_at DESC LIMIT 20;

-- F. No real buyer touched: expect 0 rows
SELECT id, company_name FROM buyers WHERE dashboard_unlock_enabled AND id <> 4;

-- G. No homeowner email or SMS for the test leads: expect 0 rows each
SELECT id FROM homeowner_emails WHERE lead_id IN (<lead1>, <lead2>);
SELECT id FROM lead_phone_verifications WHERE lead_id IN (<lead1>, <lead2>);
```

## Record of results

| Step | Expected | PASS/FAIL | Evidence |
|---|---|---|---|
| P1–P5 | as above | | |
| 1 | £0 package, 1 credit | | |
| 2 | only test buyer on | | |
| 3 | offer open 24h, preview redacted | | |
| 4 | 1 credit spent, details released, buyer email + internal copy, no homeowner email | | |
| 5 | declined, nothing spent, no details | | |
| 6 | 1 used, 0 remaining | | |
| 7 | switch off for everyone | | |
| 8 A–G | as commented | | |

## Stop conditions

Stop immediately and report, changing nothing else, if:
- any email goes to an address that is not Fabien's;
- a credit is spent on the decline, or more than one on the unlock;
- the preview shows the lead's name, email or postcode before unlock;
- any buyer other than HLX-BYR-000004 appears switched on;
- any screen shows an error you did not expect.

If stopped mid-way: switch Stage 3 off for HLX-BYR-000004 (step 7). That is always safe.

## Afterwards

The ledger keeps every record permanently by design (packages and allocations cannot be deleted). All are labelled TEST. The £0 package is used up, so it can never be refunded or spent.

Optional tidy-up, **needs Fabien's go-ahead** (a production write): close test lead 2 so it never appears as available.

```sql
UPDATE leads SET status = 'REJECTED'
 WHERE id = <lead2> AND homeowner_name LIKE 'TEST LEAD 2 - Claude verification%';
```

Even without it, lead 2 cannot be offered to any other buyer: an offer needs a homeowner agreement recorded for that specific buyer.
