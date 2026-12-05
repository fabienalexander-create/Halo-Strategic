// Buyer dashboard, stage 4: "Report a problem" (Fabien approved 2026-12-05; decisions of 3 Dec).
// A buyer files a claim on a lead they have unlocked. It goes through the SAME recorder the admin
// uses (recordReplacementRequest), so every existing rule holds: one open claim per lead, recorded
// as PENDING_ADMIN_REVIEW, the database guard on top. Fabien still decides every claim in admin.
// Dashboard-only rule: reports close five calendar days after delivery (the Lead Replacement
// Policy window). Later claims are still recorded by Fabien in admin.
import { Resend } from 'resend';
import { LedgerError, recordReplacementRequest, type ReplacementReasonCode } from './creditsLedger';
import { canonicalUrl } from './seo';
import { categoryLabel } from './industries';
import { leadReference } from './buyerDashboard';
import { detailRows, leadEmailLayout, link, paragraph, primaryButton, signOff, smallNote } from './leadEmailLayout';
import type { EmailContent } from './emailTemplates';

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pool = any;

export const REPORT_WINDOW_DAYS = 5;

/** Reasons a buyer can choose on the dashboard, in the buyer's words. Booked-appointment outcomes
 *  (no-show, cancelled) are not here: the database needs Fabien to record the outcome first. */
export const DASHBOARD_REASONS: Record<string, string> = {
  INVALID_CONTACT: 'Phone number or email is wrong',
  INCORRECT_INDIVIDUAL: 'The person says they did not make the enquiry',
  UNREACHABLE_DOCUMENTED: "Can't reach them despite several attempts",
  NO_GENUINE_INTEREST: 'They are not actually interested',
  INCORRECT_SERVICE: 'They want a different service',
  DUPLICATE: "I've already had this enquiry",
  INACCURATE_DETAILS: 'The details are inaccurate',
  OTHER: 'Something else',
};

export class ReportError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function reportClosesAt(deliveredAt: string | Date): Date {
  return new Date(new Date(deliveredAt).getTime() + REPORT_WINDOW_DAYS * 24 * 3600 * 1000);
}

function parseReference(reference: unknown): number | null {
  const m = typeof reference === 'string' ? /^HLX-LEAD-(\d{1,9})$/.exec(reference.trim()) : null;
  return m ? Number(m[1]) : null;
}

/**
 * Files a claim for one of this buyer's unlocked leads. The buyer comes from the session, never the
 * request; a lead that isn't theirs looks exactly like one that doesn't exist.
 */
export async function submitProblemReport(
  pool: Pool,
  buyer: { id: number },
  user: { id: number },
  input: { reference: unknown; reasonCode: unknown; description: unknown },
): Promise<{ id: number; allocationId: number }> {
  const leadId = parseReference(input.reference);
  if (!leadId) throw new ReportError('No such lead.', 404);
  const reasonCode = String(input.reasonCode ?? '');
  if (!(reasonCode in DASHBOARD_REASONS)) throw new ReportError('Choose a reason from the list.', 400);
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length < 10) throw new ReportError('Please describe what happened (at least a sentence), including how you tried to reach them.', 400);
  if (description.length > 2000) throw new ReportError('Please keep the description under 2,000 characters.', 400);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(description)) throw new ReportError('The description contains characters we cannot accept.', 400);

  const rows = (await pool.query(
    `SELECT la.id AS allocation_id, d.delivered_at, l.lead_type
       FROM lead_allocations la
       JOIN LATERAL (SELECT delivered_at FROM deliveries WHERE lead_allocation_id = la.id AND status = 'SENT'
                      ORDER BY delivered_at, id LIMIT 1) d ON true
       JOIN leads l ON l.id = la.lead_id
      WHERE la.buyer_id = $1 AND la.lead_id = $2 AND la.status = 'PURCHASED'
      ORDER BY la.id DESC LIMIT 1`, [buyer.id, leadId])).rows;
  const a = rows[0];
  if (!a) throw new ReportError('No such lead.', 404);
  const earlier = (await pool.query(
    `SELECT 1 FROM replacement_requests r JOIN deliveries d ON d.id = r.delivery_id WHERE d.lead_allocation_id = $1 LIMIT 1`,
    [a.allocation_id])).rows;
  if (earlier.length > 0) throw new ReportError("You've already reported this lead. If you have more to add, reply to your lead email.", 409);
  if (Date.now() > reportClosesAt(a.delivered_at).getTime()) {
    throw new ReportError(`Reports close ${REPORT_WINDOW_DAYS} days after a lead is delivered. Reply to your lead email and we'll look at it.`, 409);
  }
  try {
    const r = await recordReplacementRequest(pool, `buyer_user:${user.id}`, {
      leadAllocationId: a.allocation_id as number,
      reasonCode: reasonCode as ReplacementReasonCode,
      reason: description,
      reportedAt: new Date().toISOString(),
    });
    return { id: r.id, allocationId: a.allocation_id as number };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/uq_replacement_requests_open_per_delivery/.test(msg) || /uq_replacement_requests_open_per_delivery/.test(String((err as { cause?: unknown })?.cause ?? ''))) {
      throw new ReportError("You've already reported this lead. We'll update you when it's reviewed.", 409);
    }
    if (err instanceof LedgerError) throw new ReportError(err.message, err.status);
    throw err;
  }
}

// ---- emails ------------------------------------------------------------------------------------

const FROM_ADDRESS = 'Halo Strategic <hello@halostrategic.com>';
const REPLY_TO = 'hello@halostrategic.com';
const BUYER_FOOTER = 'Halo Lead Exchange is part of Halo Strategic. You are receiving this because you are an approved buyer.';
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

async function recordAndSend(db: Db, requestId: number, emailType: 'ADMIN_NEW_REPORT' | 'BUYER_REPORT_OUTCOME', recipient: string, content: EmailContent) {
  const inserted = await db.sql`
    INSERT INTO problem_report_emails (replacement_request_id, email_type, recipient) VALUES (${requestId}, ${emailType}, ${recipient})
    ON CONFLICT (replacement_request_id, email_type) DO NOTHING RETURNING id`;
  if (inserted.length === 0) return { sent: false, reason: 'already sent' };
  const id = inserted[0].id as number;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    await db.sql`UPDATE problem_report_emails SET status = 'FAILED', error_message = 'RESEND_API_KEY is not configured' WHERE id = ${id}`;
    return { sent: false, reason: 'no email provider configured' };
  }
  try {
    const { data, error } = await new Resend(apiKey).emails.send({ from: FROM_ADDRESS, replyTo: REPLY_TO, to: recipient, subject: content.subject, html: content.html, text: content.text });
    if (error) {
      await db.sql`UPDATE problem_report_emails SET status = 'FAILED', error_message = ${error.message ?? String(error)} WHERE id = ${id}`;
      return { sent: false, reason: 'provider refused' };
    }
    await db.sql`UPDATE problem_report_emails SET status = 'SENT', sent_at = now(), provider_message_id = ${data?.id ?? null} WHERE id = ${id}`;
    return { sent: true };
  } catch (err) {
    await db.sql`UPDATE problem_report_emails SET status = 'FAILED', outcome_unknown = true, error_message = ${`Outcome unknown: ${err instanceof Error ? err.message : String(err)}`} WHERE id = ${id}`;
    return { sent: false, reason: 'outcome unknown' };
  }
}

async function claimRow(db: Db, requestId: number) {
  return (await db.sql`
    SELECT r.id, r.status, r.resolution, r.reason_code, r.reason, r.reported_at, r.recorded_by, r.refund_amount,
           d.delivered_at, la.lead_id, la.buyer_id, b.company_name, b.contact_name, b.contact_email, b.application_reference,
           i.slug AS industry_slug
      FROM replacement_requests r
      JOIN deliveries d ON d.id = r.delivery_id
      JOIN lead_allocations la ON la.id = d.lead_allocation_id
      JOIN buyers b ON b.id = la.buyer_id
      JOIN leads l ON l.id = la.lead_id
      JOIN industries i ON i.id = l.industry_id
     WHERE r.id = ${requestId}`)[0];
}

/** Tells the admin mailbox a buyer filed a report. Never throws. */
export async function notifyAdminOfReport(db: Db, requestId: number) {
  try {
    const r = await claimRow(db, requestId);
    if (!r) return { sent: false, reason: 'not found' };
    const admins = (await db.sql`SELECT email FROM admin_users ORDER BY id`).map((x) => x.email as string).join(',');
    if (!admins) return { sent: false, reason: 'no admin mailbox' };
    const ref = leadReference(r.lead_id as number);
    const days = Math.floor((new Date(r.reported_at as string).getTime() - new Date(r.delivered_at as string).getTime()) / 86400000);
    const reason = DASHBOARD_REASONS[r.reason_code as string] ?? String(r.reason_code);
    const adminUrl = canonicalUrl('/admin/credits');
    const content: EmailContent = {
      subject: `[Internal] Problem reported on ${ref} by ${r.company_name}`,
      text: `${r.company_name} (${r.application_reference}) reported a problem from their dashboard.

Lead: ${ref} (${categoryLabel(r.industry_slug as string)})
Reason: ${reason}
Days after delivery: ${days}
What they said: ${r.reason}

Review it in admin: ${adminUrl}`,
      html: leadEmailLayout({
        title: `Problem reported on ${esc(ref)}`, preheader: esc(`${r.company_name}: ${reason}`), eyebrow: 'Internal: problem reported',
        headline: esc(String(r.company_name)), badgeText: esc(ref),
        bodyHtml: `${paragraph('A buyer reported a problem from their dashboard. It is waiting for your decision.')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;">
${detailRows([
  { label: 'Buyer', valueHtml: `${esc(String(r.company_name))} · ${esc(String(r.application_reference))}` },
  { label: 'Lead', valueHtml: `${esc(ref)} (${esc(categoryLabel(r.industry_slug as string))})` },
  { label: 'Reason', valueHtml: `<strong>${esc(reason)}</strong>` },
  { label: 'Days after delivery', valueHtml: String(days) },
  { label: 'What they said', valueHtml: esc(String(r.reason)) },
])}
</table>
${primaryButton(adminUrl, 'Review in admin')}`,
        footerHtml: 'Internal notification for Halo Lead Exchange admins.',
      }),
    };
    return await recordAndSend(db, requestId, 'ADMIN_NEW_REPORT', admins, content);
  } catch (err) {
    console.error(`Admin report notification failed for request ${requestId}`, err);
    return { sent: false, reason: 'error' };
  }
}

/**
 * Tells the buyer how a report they filed from the dashboard ended: denied, or resolved (credit
 * restored, replacement supplied, refunded). Only for reports the buyer filed themselves; claims
 * Fabien recorded by phone or email are answered by him directly, as today. Never throws.
 */
export async function notifyBuyerOfOutcome(db: Db, requestId: number) {
  try {
    const r = await claimRow(db, requestId);
    if (!r) return { sent: false, reason: 'not found' };
    if (!String(r.recorded_by ?? '').startsWith('buyer_user:')) return { sent: false, reason: 'recorded by admin' };
    const ref = leadReference(r.lead_id as number);
    const dashboard = canonicalUrl('/account');
    let headline: string, line: string;
    if (r.status === 'DENIED') {
      headline = 'Not approved';
      line = `We've reviewed your report on ${ref} and it hasn't been approved under the replacement policy. If you'd like to talk it through, just reply to this email.`;
    } else if (r.resolution === 'CREDIT_RESTORED') {
      headline = 'Credit restored';
      line = `We've approved your report on ${ref} and restored the credit to your account.`;
    } else if (r.resolution === 'REPLACEMENT_SUPPLIED') {
      headline = 'Replacement supplied';
      line = `We've approved your report on ${ref} and supplied a replacement lead. Its details are in your dashboard.`;
    } else if (r.resolution === 'REFUNDED') {
      headline = 'Refunded';
      line = `We've approved your report on ${ref} and refunded ${r.refund_amount ? `£${Number(r.refund_amount).toFixed(2).replace(/\.00$/, '')}` : 'the lead price'} by bank transfer.`;
    } else {
      return { sent: false, reason: 'not finished yet' };
    }
    const content: EmailContent = {
      subject: `Your report on ${ref}: ${headline.toLowerCase()}`,
      text: `Hi ${r.contact_name},

${line}

Your dashboard: ${dashboard}

Kind regards,
Halo Strategic`,
      html: leadEmailLayout({
        title: `Your report on ${esc(ref)}`, preheader: esc(line), eyebrow: 'Problem report', headline: esc(headline), badgeText: esc(ref),
        bodyHtml: `${paragraph(`Hi ${esc(String(r.contact_name))},`)}
${paragraph(esc(line))}
${smallNote(`See it any time in ${link(dashboard, 'your dashboard')}.`)}
${signOff()}`,
        footerHtml: BUYER_FOOTER,
      }),
    };
    return await recordAndSend(db, requestId, 'BUYER_REPORT_OUTCOME', String(r.contact_email), content);
  } catch (err) {
    console.error(`Buyer report outcome email failed for request ${requestId}`, err);
    return { sent: false, reason: 'error' };
  }
}
