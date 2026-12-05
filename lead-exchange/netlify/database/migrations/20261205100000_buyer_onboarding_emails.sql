-- Buyer onboarding emails (prepared 2026-12-05, not yet approved for production). Additive only.
--
-- 1. buyers gains the owner-set starter pack for that buyer: how many leads, the amount, and the
--    individual Tide payment link Fabien created for exactly that pack. All three are set together
--    or not at all. The link is only ever shown to the buyer; nothing here records a payment.
--    Credits still come only from a package the owner records after checking Tide.
--
-- 2. buyer_onboarding_emails: one row per email sent (or attempted). The unique key
--    (buyer_id, email_type, period_key) is what stops duplicates:
--      BUYER_LIVE              period_key 'once'      -- at most one ever
--      STARTER_PACK_REMINDER   period_key 'once'      -- at most one ever
--      CREDITS_ADDED           period_key = package id -- one per recorded package
--      CREDITS_RUNNING_LOW     period_key = '<lead type>:<newest package id>' -- one per top-up
--
-- Rollback (safe at any time; nothing references the table):
--   DROP TABLE buyer_onboarding_emails;
--   ALTER TABLE buyers DROP CONSTRAINT buyers_starter_pack_check,
--     DROP COLUMN starter_pack_leads, DROP COLUMN starter_pack_amount,
--     DROP COLUMN starter_pack_payment_url, DROP COLUMN starter_pack_set_by, DROP COLUMN starter_pack_set_at;

ALTER TABLE buyers
  ADD COLUMN starter_pack_leads INTEGER,
  ADD COLUMN starter_pack_amount NUMERIC,
  ADD COLUMN starter_pack_payment_url TEXT,
  ADD COLUMN starter_pack_set_by TEXT,
  ADD COLUMN starter_pack_set_at TIMESTAMPTZ,
  ADD CONSTRAINT buyers_starter_pack_check CHECK (
    (starter_pack_leads IS NULL AND starter_pack_amount IS NULL AND starter_pack_payment_url IS NULL)
    OR (starter_pack_leads > 0 AND starter_pack_amount >= 0
        AND starter_pack_payment_url ~ '^https://[^\s]+$' AND starter_pack_set_by IS NOT NULL)
  );

CREATE TABLE buyer_onboarding_emails (
  id SERIAL PRIMARY KEY,
  buyer_id INTEGER NOT NULL REFERENCES buyers(id),
  email_type TEXT NOT NULL CHECK (email_type IN ('BUYER_LIVE', 'STARTER_PACK_REMINDER', 'CREDITS_ADDED', 'CREDITS_RUNNING_LOW')),
  period_key TEXT NOT NULL CHECK (length(period_key) > 0),
  buyer_package_id INTEGER REFERENCES buyer_packages(id),
  recipient TEXT NOT NULL CHECK (length(trim(recipient)) > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  provider_message_id TEXT,
  error_message TEXT,
  outcome_unknown BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  UNIQUE (buyer_id, email_type, period_key),
  CHECK ((email_type = 'CREDITS_ADDED') = (buyer_package_id IS NOT NULL))
);
CREATE INDEX idx_buyer_onboarding_emails_buyer ON buyer_onboarding_emails (buyer_id, email_type);
