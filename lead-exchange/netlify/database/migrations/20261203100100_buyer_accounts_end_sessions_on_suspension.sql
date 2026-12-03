-- Buyer dashboard stage 1, security review fix 1 (2026-12-03, not yet approved for production).
-- When a buyer stops being ACTIVE (suspended, or any other status), every session of every one of
-- its users ends and every unused sign-in link stops working. Without this, reactivating a buyer
-- would quietly bring back sessions issued before the suspension (up to 12 hours old). After
-- reactivation each person has to sign in again.
--
-- A trigger rather than application code, so it applies however the status changes: the admin
-- decision route, the activate route, or a manual update in the database.
-- Additive only: one function and one trigger. No existing row, column or trigger changes.
--
-- Rollback (safe at any time):
--   DROP TRIGGER buyers_end_buyer_user_sessions ON buyers;
--   DROP FUNCTION buyers_end_buyer_user_sessions();

CREATE FUNCTION buyers_end_buyer_user_sessions() RETURNS trigger AS $$
BEGIN
  IF OLD.application_status = 'ACTIVE' AND NEW.application_status IS DISTINCT FROM 'ACTIVE' THEN
    UPDATE buyer_users SET session_version = session_version + 1 WHERE buyer_id = NEW.id;
    UPDATE buyer_login_tokens SET used_at = now()
     WHERE used_at IS NULL AND buyer_user_id IN (SELECT id FROM buyer_users WHERE buyer_id = NEW.id);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER buyers_end_buyer_user_sessions
  AFTER UPDATE OF application_status ON buyers
  FOR EACH ROW EXECUTE FUNCTION buyers_end_buyer_user_sessions();
