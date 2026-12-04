# Exclusive allocation lock

Status: PROPOSED, not approved for production. Tested only on local throwaway databases
(`lib/exclusiveAllocationLock.integration.test.ts`).

## The problem

`lead_allocations_guard` refuses an EXCLUSIVE_WINDOW allocation while any other allocation for the
lead is live. Nothing refused the reverse: a SHARED allocation added while another buyer already
holds the lead exclusively. The admin allocate screen allowed it, so a buyer promised a lead
exclusively could find it also sold to a shared buyer.

## The fix (20261203130000_exclusive_allocation_lock.sql + allocate route)

- New trigger `trg_lead_allocations_a_exclusive_lock`. When an allocation becomes live (inserted
  live, moved into OFFERED/ACCEPTED/PURCHASED, or its type changed while live) it:
  1. locks the lead's row, so every allocation becoming live for one lead runs one at a time; two
     requests at the same moment can never both pass;
  2. refuses a SHARED allocation if another buyer holds the lead exclusively (an exclusive offer
     whose time has run out does not count).
- The allocate route makes the same check under the lead lock it already takes, and says clearly
  why it refused.
- `lead_allocations_guard` and every other trigger are unchanged. Every existing safeguard still
  applies (exclusive refused next to any live allocation; one live exclusive per lead; buyer
  contract type; homeowner confirmation; packages; replacements; appointments).
- No existing row is changed. Rows that already conflict stay as they are; they can still be
  updated or ended, but not made live again while the conflict exists.
- Must be applied before `20261204100000_buyer_offers_unlock.sql` (dashboard stage 3) if both ship.

## Check production for existing conflicts (read-only, run before merging)

<!-- find-conflicts-sql:start -->
```sql
SELECT ex.lead_id,
       ex.id AS exclusive_allocation_id, ex.buyer_id AS exclusive_buyer_id, ex.status AS exclusive_status,
       sh.id AS shared_allocation_id, sh.buyer_id AS shared_buyer_id, sh.status AS shared_status
  FROM lead_allocations ex
  JOIN lead_allocations sh ON sh.lead_id = ex.lead_id AND sh.id <> ex.id
 WHERE ex.allocation_type = 'EXCLUSIVE_WINDOW' AND ex.status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
   AND sh.allocation_type = 'SHARED' AND sh.status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
 ORDER BY ex.lead_id;
```
<!-- find-conflicts-sql:end -->

Any rows returned are leads already held exclusively by one buyer and shared with another. The fix
leaves them alone; what to do about each (for example a refund or a conversation with the
exclusive buyer) is a business decision for Fabien.

## Rollback (only with approval; safe at any time)

<!-- rollback-sql:start -->
```sql
DROP TRIGGER trg_lead_allocations_a_exclusive_lock ON lead_allocations;
DROP FUNCTION lead_allocations_exclusive_lock();
```
<!-- rollback-sql:end -->
