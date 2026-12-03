# Buyer accounts (dashboard stage 1): rollback

Status: DOCUMENTATION ONLY. Tested only on local throwaway databases
(`lib/buyerAccounts.integration.test.ts`, before and after real use). Do not run against
production without Fabien's explicit approval.

## What the migrations add

`20261203100000_buyer_accounts.sql`:
- table `buyer_users`: who may sign in for which buyer (added and disabled by the owner)
- table `buyer_login_tokens`: hashes of single-use sign-in links, 15-minute expiry

`20261203100100_buyer_accounts_end_sessions_on_suspension.sql` (security review fix 1):
- function and trigger `buyers_end_buyer_user_sessions` on `buyers`: when a buyer stops being
  ACTIVE, its users' sessions and unused sign-in links end

No existing table, column, trigger or row is changed; the only addition to an existing table is the new trigger on `buyers`, which writes only to the two new tables. No money moves in this stage.

## Turning sign-in off without a rollback

Unset `BUYER_SESSION_SECRET` on the Lead Exchange site and redeploy. Every buyer route then refuses
(the session code fails closed) and nobody can sign in. Admin is unaffected. This is the quickest
way to stop buyer access and needs no database change.

## When rollback is safe

At any time: nothing else references these two tables, and the trigger only touches them. What is lost is the list of buyer users and
their sign-in history, which is copied to backup tables first. The audit log keeps every add,
disable, sign-in and sign-out.

## Rollback SQL (one transaction, only with approval)

<!-- rollback-sql:start -->
```sql
BEGIN;

DROP TRIGGER buyers_end_buyer_user_sessions ON buyers;
DROP FUNCTION buyers_end_buyer_user_sessions();

CREATE TABLE buyer_users_backup AS SELECT * FROM buyer_users;
CREATE TABLE buyer_login_tokens_backup AS SELECT id, buyer_user_id, created_at, expires_at, used_at FROM buyer_login_tokens;

DROP TABLE buyer_login_tokens;
DROP TABLE buyer_users;

COMMIT;
```
<!-- rollback-sql:end -->

The token backup leaves out `token_hash`, so it can never be used to sign in.

## Re-applying after a rollback

Run both migration files again, in order. Restore users from `buyer_users_backup` only if Fabien wants the same
people back; otherwise add them again from Admin → Buyer Dashboard Access.

## Remove the code too

Reverting the PR removes `/account`, `/api/buyer/*` and the admin page. Do that before or with the
rollback, so no deployed code queries the dropped tables.
