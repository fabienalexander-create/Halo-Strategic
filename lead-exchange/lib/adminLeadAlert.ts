// Internal new-lead alert (Fabien, 2026-12-08, before Meta ads start): emails the admin mailbox the
// moment a lead arrives, and again when a Meta homeowner finishes their details, so a fresh lead is
// picked up quickly. Internal only: never sent to a homeowner or a buyer. Best effort: never throws,
// so it can never block or undo the enquiry that triggered it.
import { Resend } from 'resend';
import { categoryLabel } from './industries';
import { canonicalUrl } from './seo';
import { detailRows, leadEmailLayout, paragraph, primaryButton } from './leadEmailLayout';

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

const FROM_ADDRESS = 'Halo Strategic <hello@halostrategic.com>';
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type AdminLeadEvent = 'NEW_WEBSITE' | 'NEW_META' | 'META_COMPLETED';

const HEADLINES: Record<AdminLeadEvent, (ref: string) => string> = {
  NEW_WEBSITE: (ref) => `New website lead ${ref}: ready to review`,
  NEW_META: (ref) => `New Meta lead ${ref}: waiting for the homeowner to finish`,
  META_COMPLETED: (ref) => `Meta lead ${ref} finished: ready to review`,
};

export async function notifyAdminsOfLead(db: Db, leadId: number, event: AdminLeadEvent): Promise<{ sent: boolean; reason?: string }> {
  try {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return { sent: false, reason: 'no email provider configured' };
    const admins = (await db.sql`SELECT email FROM admin_users ORDER BY id`).map((r) => String(r.email)).join(',');
    if (!admins) return { sent: false, reason: 'no admin users' };
    const rows = await db.sql`
      SELECT l.homeowner_name, l.postcode, l.homeowner_contact->>'mobile' AS mobile, l.homeowner_contact->>'email' AS email,
             i.slug AS industry_slug, l.qualification_answers->'review_reasons' AS review_reasons,
             EXISTS (SELECT 1 FROM homeowner_emails h WHERE h.lead_id = l.id AND h.email_type = 'HOMEOWNER_FOLLOW_UP' AND h.status = 'SENT') AS follow_up_sent
        FROM leads l JOIN industries i ON i.id = l.industry_id WHERE l.id = ${leadId}`;
    if (rows.length === 0) return { sent: false, reason: 'lead not found' };
    const l = rows[0] as { homeowner_name: string; postcode: string; mobile: string | null; email: string | null; industry_slug: string; review_reasons: unknown; follow_up_sent: boolean };
    const ref = `HLX-LEAD-${String(leadId).padStart(6, '0')}`;
    const headline = HEADLINES[event](ref);
    const reasons = Array.isArray(l.review_reasons) ? (l.review_reasons as string[]).filter((r) => r !== 'awaiting_qualification') : [];
    const next = event === 'NEW_META'
      ? (l.follow_up_sent
        ? 'We emailed the homeowner their link to finish the enquiry. You will get another alert when they do. Until then it cannot be allocated; a quick call can help.'
        : 'The homeowner could NOT be emailed their link (no email address, or the email failed). Phone them: until they finish online, the lead cannot be allocated.')
      : 'Check it in admin, record the homeowner confirmation and allocate it to a suitable buyer.';
    const details: Array<[string, string]> = [
      ['Category', categoryLabel(l.industry_slug)], ['Name', l.homeowner_name ?? ''], ['Postcode', l.postcode ?? ''],
      ['Mobile', l.mobile ?? ''], ['Email', l.email ?? ''], ['Flags', reasons.length ? reasons.join(', ') : 'none'],
    ];
    const link = canonicalUrl('/admin/leads');
    const text = `${headline}\n\n${details.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nNext: ${next}\n\n${link}\n`;
    const html = leadEmailLayout({
      title: esc(headline), preheader: esc(`${categoryLabel(l.industry_slug)}, ${l.postcode ?? ''}`),
      eyebrow: 'Internal: new lead', headline: esc(headline),
      bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:4px;">
${detailRows(details.map(([k, v]) => ({ label: esc(k), valueHtml: esc(v) })))}
</table>
${paragraph(esc(next))}
${primaryButton(link, 'Open leads in admin')}`,
      footerHtml: 'Internal notification for Halo Lead Exchange admins.',
    });
    const { error } = await new Resend(apiKey).emails.send({ from: FROM_ADDRESS, to: admins, subject: `[Internal] ${headline}`, html, text });
    if (error) {
      console.error(`Admin lead alert refused for lead ${leadId}`, error.message);
      return { sent: false, reason: 'provider refused' };
    }
    return { sent: true };
  } catch (err) {
    console.error(`Admin lead alert failed for lead ${leadId}`, err instanceof Error ? err.message : err);
    return { sent: false, reason: 'error' };
  }
}
