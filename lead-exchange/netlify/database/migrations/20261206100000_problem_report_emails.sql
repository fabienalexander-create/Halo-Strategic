-- Buyer dashboard, stage 4: problem reports from the dashboard (Fabien approved, 2026-12-05).
-- Additive only: one new table. Buyers file claims through the existing replacement_requests
-- rules (one open claim per lead, recorded as PENDING_ADMIN_REVIEW, every decision by Fabien);
-- nothing about claims, credits or refunds changes here.
--
-- problem_report_emails: one row per email about a claim. Unique per (claim, email type), so each
-- is sent at most once:
--   ADMIN_NEW_REPORT       -- to the admin mailbox when a buyer files a report from the dashboard
--   BUYER_REPORT_OUTCOME   -- to the buyer once the claim is denied or resolved
--
-- Rollback (safe at any time; nothing references the table): DROP TABLE problem_report_emails;

CREATE TABLE problem_report_emails (
  id SERIAL PRIMARY KEY,
  replacement_request_id INTEGER NOT NULL REFERENCES replacement_requests(id),
  email_type TEXT NOT NULL CHECK (email_type IN ('ADMIN_NEW_REPORT', 'BUYER_REPORT_OUTCOME')),
  recipient TEXT NOT NULL CHECK (length(trim(recipient)) > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  provider_message_id TEXT,
  error_message TEXT,
  outcome_unknown BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  UNIQUE (replacement_request_id, email_type)
);
