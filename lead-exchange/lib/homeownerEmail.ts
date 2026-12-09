import { Resend } from 'resend';
import { categoryLabel } from './industries';
import { homeownerEnquiryReceivedEmail, homeownerFollowUpEmail, homeownerMatchedEmail, type AppointmentDetails, type EmailContent } from './emailTemplates';
import { FOLLOW_UP_TOKEN_TTL_DAYS, hashFollowUpToken, isFollowUpIndustry } from './metaFollowUpToken';

// Homeowner emails (prepared 2026-12-01, awaiting Fabien's approval). Two emails, each sent at most
// once and only when every condition below holds. Nothing is sent unless HOMEOWNER_EMAILS_ENABLED
// is exactly "true": with it unset, both functions return { sent: false, reason: 'disabled' }
// without touching the database. Neither function ever throws: a failed email must never undo or
// block the enquiry, allocation or release that triggered it.
//
// Enquiry received -- conditions:
//   * the lead came from the website form (status NEW, not a Meta lead still QUALIFICATION_PENDING);
//   * the homeowner gave the required consent to be contacted about this enquiry;
//   * there is an email address.
// Business matched -- conditions (Fabien: only after the homeowner explicitly agreed to THAT
// introduction):
//   * the allocation is live (PURCHASED) and has actually been released (a SENT delivery exists),
//     so "we've passed your enquiry to X" is true when the email arrives;
//   * its homeowner confirmation exists, is for this same lead AND this same business, and has not
//     been withdrawn -- the business is named exactly as recorded on that confirmation;
//   * the homeowner gave the contact consent and there is an email address.

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

export type HomeownerEmailResult =
  | { sent: true }
  | { sent: false; reason: string };

export function homeownerEmailsEnabled(): boolean {
  return process.env.HOMEOWNER_EMAILS_ENABLED === 'true';
}

const FROM_ADDRESS = 'Halo Strategic <hello@halostrategic.com>';
const REPLY_TO = 'hello@halostrategic.com';

function firstName(fullName: string): string {
  return (fullName ?? '').trim().split(/\s+/)[0] || 'there';
}

function leadReference(leadId: number): string {
  return `HLX-LEAD-${String(leadId).padStart(6, '0')}`;
}

// Records the email (once) and sends it. Only the request whose INSERT succeeds sends, so a retried
// or duplicated trigger can never send the same email twice.
async function recordAndSend(
  db: Db,
  row: { leadId: number; allocationId: number | null; emailType: 'HOMEOWNER_ENQUIRY_RECEIVED' | 'HOMEOWNER_MATCHED' | 'HOMEOWNER_FOLLOW_UP'; recipient: string },
  content: EmailContent,
): Promise<HomeownerEmailResult> {
  const inserted = await db.sql`
    INSERT INTO homeowner_emails (lead_id, lead_allocation_id, email_type, recipient)
    VALUES (${row.leadId}, ${row.allocationId}, ${row.emailType}, ${row.recipient})
    ON CONFLICT DO NOTHING
    RETURNING id
  `;
  if (inserted.length === 0) return { sent: false, reason: 'already sent' };
  const id = inserted[0].id as number;

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    await db.sql`UPDATE homeowner_emails SET status = 'FAILED', error_message = 'RESEND_API_KEY is not configured' WHERE id = ${id}`;
    return { sent: false, reason: 'no email provider configured' };
  }
  try {
    const { data, error } = await new Resend(apiKey).emails.send({
      from: FROM_ADDRESS, replyTo: REPLY_TO, to: row.recipient,
      subject: content.subject, html: content.html, text: content.text,
    });
    if (error) {
      await db.sql`UPDATE homeowner_emails SET status = 'FAILED', error_message = ${error.message ?? String(error)} WHERE id = ${id}`;
      return { sent: false, reason: 'provider refused' };
    }
    await db.sql`UPDATE homeowner_emails SET status = 'SENT', sent_at = now(), provider_message_id = ${data?.id ?? null} WHERE id = ${id}`;
    return { sent: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.sql`UPDATE homeowner_emails SET status = 'FAILED', outcome_unknown = true, error_message = ${`Outcome unknown: ${message}`} WHERE id = ${id}`;
    return { sent: false, reason: 'outcome unknown' };
  }
}

export async function sendHomeownerEnquiryReceived(db: Db, leadId: number): Promise<HomeownerEmailResult> {
  if (!homeownerEmailsEnabled()) return { sent: false, reason: 'disabled' };
  try {
    const rows = await db.sql`
      SELECT l.id, l.status, l.homeowner_name, l.postcode, l.homeowner_contact->>'email' AS email,
             (l.qualification_answers->>'consent_contact') = 'true' AS consent_contact, i.slug AS industry_slug
        FROM leads l JOIN industries i ON i.id = l.industry_id
       WHERE l.id = ${leadId}
    `;
    if (rows.length === 0) return { sent: false, reason: 'lead not found' };
    const lead = rows[0] as { status: string; homeowner_name: string; postcode: string; email: string | null; consent_contact: boolean; industry_slug: string };
    if (lead.status !== 'NEW') return { sent: false, reason: `lead is ${lead.status}` };
    if (!lead.consent_contact) return { sent: false, reason: 'no consent to be contacted' };
    if (!lead.email?.trim()) return { sent: false, reason: 'no email address' };
    const content = homeownerEnquiryReceivedEmail({
      firstName: firstName(lead.homeowner_name), leadReference: leadReference(leadId),
      serviceLabel: categoryLabel(lead.industry_slug), postcode: lead.postcode,
    });
    return await recordAndSend(db, { leadId, allocationId: null, emailType: 'HOMEOWNER_ENQUIRY_RECEIVED', recipient: lead.email.trim() }, content);
  } catch (err) {
    console.error(`Homeowner enquiry-received email failed for lead ${leadId}`, err);
    return { sent: false, reason: 'error' };
  }
}

// Meta follow-up (Fabien, 2026-12-08: SMS is staying off) -- conditions:
//   * the lead came from a Meta Instant Form and is still awaiting qualification;
//   * the link in this email is the lead's current, unused, unexpired link (checked by its hash,
//     so a link that a text or an earlier email already replaced is never sent);
//   * the industry has a completion page (spray foam, solar);
//   * there is an email address (the Instant Form asks for one).
// No contact consent is required here: the email answers the homeowner's own enquiry and asks for
// that consent; nothing is shared and nobody else is contacted until they give it.
export async function sendHomeownerFollowUp(db: Db, leadId: number, rawToken: string, followUpUrl: string): Promise<HomeownerEmailResult> {
  if (!homeownerEmailsEnabled()) return { sent: false, reason: 'disabled' };
  try {
    const rows = await db.sql`
      SELECT l.status, l.homeowner_name, l.homeowner_contact->>'email' AS email, i.slug AS industry_slug,
             (l.follow_up_token_hash = ${hashFollowUpToken(rawToken)} AND l.follow_up_token_used_at IS NULL
               AND l.follow_up_token_expires_at > now()) AS link_current
        FROM leads l JOIN industries i ON i.id = l.industry_id
       WHERE l.id = ${leadId}
    `;
    if (rows.length === 0) return { sent: false, reason: 'lead not found' };
    const lead = rows[0] as { status: string; homeowner_name: string; email: string | null; industry_slug: string; link_current: boolean };
    if (lead.status !== 'QUALIFICATION_PENDING') return { sent: false, reason: `lead is ${lead.status}` };
    if (!lead.link_current) return { sent: false, reason: 'link is no longer current' };
    if (!isFollowUpIndustry(lead.industry_slug)) return { sent: false, reason: 'no completion page for this industry' };
    if (!lead.email?.trim()) return { sent: false, reason: 'no email address' };
    const content = homeownerFollowUpEmail({
      firstName: firstName(lead.homeowner_name), leadReference: leadReference(leadId),
      serviceLabel: categoryLabel(lead.industry_slug), followUpUrl, linkValidDays: FOLLOW_UP_TOKEN_TTL_DAYS,
    });
    return await recordAndSend(db, { leadId, allocationId: null, emailType: 'HOMEOWNER_FOLLOW_UP', recipient: lead.email.trim() }, content);
  } catch (err) {
    console.error(`Homeowner follow-up email failed for lead ${leadId}`, err);
    return { sent: false, reason: 'error' };
  }
}

export async function sendHomeownerMatched(db: Db, allocationId: number): Promise<HomeownerEmailResult> {
  if (!homeownerEmailsEnabled()) return { sent: false, reason: 'disabled' };
  try {
    const rows = await db.sql`
      SELECT la.lead_id, la.buyer_id, la.status AS allocation_status,
             hc.id AS confirmation_id, hc.lead_id AS confirmation_lead_id, hc.buyer_id AS confirmation_buyer_id,
             hc.withdrawn_at, hc.named_business,
             l.homeowner_name, l.homeowner_contact->>'email' AS email,
             (l.qualification_answers->>'consent_contact') = 'true' AS consent_contact, i.slug AS industry_slug,
             EXISTS (SELECT 1 FROM deliveries d WHERE d.lead_allocation_id = la.id AND d.status = 'SENT') AS released,
             ap.scheduled_at AS appt_scheduled_at, ap.appointment_kind AS appt_kind, ap.location_notes AS appt_location_notes
        FROM lead_allocations la
        JOIN leads l ON l.id = la.lead_id
        JOIN industries i ON i.id = l.industry_id
        LEFT JOIN homeowner_confirmations hc ON hc.id = la.homeowner_confirmation_id
        LEFT JOIN lead_appointments ap ON ap.lead_allocation_id = la.id
       WHERE la.id = ${allocationId}
    `;
    if (rows.length === 0) return { sent: false, reason: 'allocation not found' };
    const r = rows[0] as {
      lead_id: number; buyer_id: number; allocation_status: string; confirmation_id: number | null;
      confirmation_lead_id: number | null; confirmation_buyer_id: number | null; withdrawn_at: string | null;
      named_business: string | null; homeowner_name: string; email: string | null; consent_contact: boolean;
      industry_slug: string; released: boolean; appt_scheduled_at: string | null; appt_kind: string | null;
      appt_location_notes: string | null;
    };
    if (r.allocation_status !== 'PURCHASED') return { sent: false, reason: `allocation is ${r.allocation_status}` };
    if (!r.released) return { sent: false, reason: 'not released to the business yet' };
    if (!r.confirmation_id || r.confirmation_lead_id !== r.lead_id || r.confirmation_buyer_id !== r.buyer_id) {
      return { sent: false, reason: 'no homeowner confirmation for this business' };
    }
    if (r.withdrawn_at) return { sent: false, reason: 'homeowner withdrew' };
    if (!r.named_business?.trim()) return { sent: false, reason: 'no business name recorded' };
    if (!r.consent_contact) return { sent: false, reason: 'no consent to be contacted' };
    if (!r.email?.trim()) return { sent: false, reason: 'no email address' };
    const appointment: AppointmentDetails | null = r.appt_scheduled_at && r.appt_kind
      ? { scheduledAt: r.appt_scheduled_at, kind: r.appt_kind as AppointmentDetails['kind'], locationNotes: r.appt_location_notes }
      : null;
    const content = homeownerMatchedEmail({
      firstName: firstName(r.homeowner_name), leadReference: leadReference(r.lead_id),
      serviceLabel: categoryLabel(r.industry_slug), namedBusiness: r.named_business.trim(), appointment,
    });
    return await recordAndSend(db, { leadId: r.lead_id, allocationId, emailType: 'HOMEOWNER_MATCHED', recipient: r.email.trim() }, content);
  } catch (err) {
    console.error(`Homeowner matched email failed for allocation ${allocationId}`, err);
    return { sent: false, reason: 'error' };
  }
}
