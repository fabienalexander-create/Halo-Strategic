-- Buyer dashboard, stage 1: buyer accounts and sign-in (prepared 2026-12-03, not yet approved for
-- production). Additive only: two new tables, nothing existing is altered. No money moves in this
-- stage and no buyer can see any lead yet; the account page is empty.
--
-- buyer_users: one row per person Fabien allows to sign in for a buyer business. Added and
-- disabled by the owner only. Access is re-checked against this table (and buyers.application_status
-- = 'ACTIVE') on every request, so disabling a user, suspending a buyer or signing out
-- (session_version + 1) ends every session on its next request.
--
-- buyer_login_tokens: single-use sign-in links. Only a SHA-256 hash of each link is stored, so a
-- copy of the database cannot be used to sign in. Links expire after 15 minutes.
--
-- Rollback (safe at any time; nothing else references these tables):
--   DROP TABLE buyer_login_tokens; DROP TABLE buyer_users;

CREATE TABLE buyer_users (
  id SERIAL PRIMARY KEY,
  buyer_id INTEGER NOT NULL REFERENCES buyers(id),
  email TEXT NOT NULL CHECK (email = lower(trim(email)) AND email LIKE '%_@_%'),
  full_name TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  added_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  disabled_at TIMESTAMPTZ,
  disabled_by TEXT,
  session_version INTEGER NOT NULL DEFAULT 1,
  last_sign_in_at TIMESTAMPTZ,
  CHECK ((disabled_at IS NULL) = (disabled_by IS NULL))
);
-- One email signs in for exactly one buyer. A disabled user keeps the row (history), so the same
-- email cannot be re-added for a different buyer without the owner deciding to re-enable it.
CREATE UNIQUE INDEX uq_buyer_users_email ON buyer_users (email);
CREATE INDEX idx_buyer_users_buyer ON buyer_users (buyer_id);

CREATE TABLE buyer_login_tokens (
  id SERIAL PRIMARY KEY,
  buyer_user_id INTEGER NOT NULL REFERENCES buyer_users(id),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  requested_ip TEXT,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);
CREATE INDEX idx_buyer_login_tokens_user_created ON buyer_login_tokens (buyer_user_id, created_at);
