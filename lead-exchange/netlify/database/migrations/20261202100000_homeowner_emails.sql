-- Homeowner emails outbox (prepared 2026-12-01, not yet approved for production). Additive only:
-- one new table, nothing existing is altered. Sending itself stays OFF until the
-- HOMEOWNER_EMAILS_ENABLED environment variable is set, so applying this migration sends nothing.
--
-- One row per email that the system decided to send. The unique index makes each email a
-- one-off: an enquiry gets at most one "received" email, and each released allocation at most one
-- "matched" email, however many times the triggering request is retried.
-- Rollback (safe at any time, no other table references it): DROP TABLE homeowner_emails;

CREATE TABLE homeowner_emails (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id),
  lead_allocation_id INTEGER REFERENCES lead_allocations(id),
  email_type TEXT NOT NULL CHECK (email_type IN ('HOMEOWNER_ENQUIRY_RECEIVED', 'HOMEOWNER_MATCHED')),
  recipient TEXT NOT NULL CHECK (length(trim(recipient)) > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  provider_message_id TEXT,
  error_message TEXT,
  outcome_unknown BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  -- A "matched" email always belongs to one allocation; an "enquiry received" email never does.
  CHECK ((email_type = 'HOMEOWNER_MATCHED') = (lead_allocation_id IS NOT NULL))
);
CREATE UNIQUE INDEX uq_homeowner_emails_once
  ON homeowner_emails (lead_id, email_type, coalesce(lead_allocation_id, 0));
