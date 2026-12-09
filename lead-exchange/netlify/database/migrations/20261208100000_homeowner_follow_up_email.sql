-- Meta follow-up email (Fabien, 2026-12-08). SMS is not being switched on, so a Meta Instant Form
-- homeowner gets their single-use "finish your enquiry" link by email instead. Adds one email type
-- to homeowner_emails; nothing else changes. Additive.
--
-- Rollback (only once no HOMEOWNER_FOLLOW_UP rows exist, or after deleting them):
--   ALTER TABLE homeowner_emails DROP CONSTRAINT homeowner_emails_email_type_check;
--   ALTER TABLE homeowner_emails ADD CONSTRAINT homeowner_emails_email_type_check
--     CHECK (email_type IN ('HOMEOWNER_ENQUIRY_RECEIVED', 'HOMEOWNER_MATCHED'));

ALTER TABLE homeowner_emails DROP CONSTRAINT homeowner_emails_email_type_check;
ALTER TABLE homeowner_emails ADD CONSTRAINT homeowner_emails_email_type_check
  CHECK (email_type IN ('HOMEOWNER_ENQUIRY_RECEIVED', 'HOMEOWNER_MATCHED', 'HOMEOWNER_FOLLOW_UP'));
