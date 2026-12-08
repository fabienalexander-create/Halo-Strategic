// Daily problem alert (Fabien approved, 6 Dec 2026). Once a day, checks for things that need a
// person, and emails the admin mailbox ONLY if there is something: failed or uncertain emails in
// the last 7 days, problem reports waiting for a decision, lead payments waiting to be checked, and
// a missing or failed weekly backup. Read only: it never retries, changes or sends anything else.
import { Resend } from 'resend';
import { canonicalUrl } from './seo';
import { detailRows, leadEmailLayout, paragraph, primaryButton } from './leadEmailLayout';

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

const FROM_ADDRESS = 'Halo Strategic <hello@halostrategic.com>';
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface DigestItem { area: string; detail: string; count: number; link: string }

export async function collectIssues(db: Db): Promise<DigestItem[]> {
  const n = async (q: PromiseLike<Array<Record<string, unknown>>>) => Number((await q)[0]?.n ?? 0);
  const failed = (await db.sql`
    SELECT source, count(*)::int AS n FROM (
      SELECT 'Application emails' AS source FROM transactional_emails WHERE (status IN ('FAILED','BOUNCED','COMPLAINED') OR outcome_unknown) AND created_at > now() - interval '7 days'
      UNION ALL SELECT 'Lead emails' FROM lead_delivery_emails WHERE (status IN ('FAILED','BOUNCED','COMPLAINED') OR outcome_unknown) AND created_at > now() - interval '7 days'
      UNION ALL SELECT 'Homeowner emails' FROM homeowner_emails WHERE (status = 'FAILED' OR outcome_unknown) AND created_at > now() - interval '7 days'
      UNION ALL SELECT 'Onboarding emails' FROM buyer_onboarding_emails WHERE (status = 'FAILED' OR outcome_unknown) AND created_at > now() - interval '7 days'
      UNION ALL SELECT 'Problem report emails' FROM problem_report_emails WHERE (status = 'FAILED' OR outcome_unknown) AND created_at > now() - interval '7 days'
      UNION ALL SELECT 'Prospect emails' FROM buyer_prospect_emails WHERE status = 'FAILED' AND created_at > now() - interval '7 days'
    ) f GROUP BY source ORDER BY source`);
  const items: DigestItem[] = failed.map((f) => ({
    area: 'Emails', detail: `${f.source}: failed, bounced or uncertain in the last 7 days`, count: Number(f.n), link: canonicalUrl('/admin/emails'),
  }));
  const reports = await n(db.sql`SELECT count(*)::int AS n FROM replacement_requests WHERE status = 'PENDING_ADMIN_REVIEW' OR (status = 'APPROVED' AND resolution IS NULL)`);
  if (reports) items.push({ area: 'Problem reports', detail: 'waiting for your decision or to be resolved', count: reports, link: canonicalUrl('/admin/credits') });
  const payments = await n(db.sql`SELECT count(*)::int AS n FROM payments WHERE status IN ('PENDING','UNDER_REVIEW') AND created_at < now() - interval '1 day'`);
  if (payments) items.push({ area: 'Lead payments', detail: 'waiting more than a day to be checked', count: payments, link: canonicalUrl('/admin/payments') });
  // Meta homeowners who haven't finished online after 2 days: worth a call (the link lasts 30 days).
  const unfinished = await n(db.sql`SELECT count(*)::int AS n FROM leads WHERE status = 'QUALIFICATION_PENDING' AND follow_up_token_used_at IS NULL AND created_at < now() - interval '2 days' AND created_at > now() - interval '30 days'`);
  if (unfinished) items.push({ area: 'Meta leads', detail: "haven't finished their details after 2 days: worth a call", count: unfinished, link: canonicalUrl('/admin/leads') });
  const lastOk = (await db.sql`SELECT max(created_at) AS at FROM db_backups WHERE status = 'OK'`)[0]?.at as string | null;
  const lastFail = (await db.sql`SELECT max(created_at) AS at FROM db_backups WHERE status = 'FAILED'`)[0]?.at as string | null;
  if (lastFail && (!lastOk || new Date(lastFail) > new Date(lastOk))) {
    items.push({ area: 'Backups', detail: 'the latest weekly backup failed', count: 1, link: canonicalUrl('/admin/backups') });
  } else if (lastOk && Date.now() - new Date(lastOk).getTime() > 8 * 24 * 3600 * 1000) {
    items.push({ area: 'Backups', detail: 'no successful backup in the last 8 days', count: 1, link: canonicalUrl('/admin/backups') });
  }
  return items;
}

/** Runs the daily check once per day; emails the admin mailbox only when there are issues. */
export async function runDailyDigest(db: Db, today = new Date().toISOString().slice(0, 10)): Promise<{ ran: boolean; issues: number; emailed: boolean }> {
  const claimed = await db.sql`INSERT INTO ops_digest_runs (run_date) VALUES (${today}::date) ON CONFLICT (run_date) DO NOTHING RETURNING run_date`;
  if (claimed.length === 0) return { ran: false, issues: 0, emailed: false };
  const items = await collectIssues(db);
  let emailed = false;
  if (items.length > 0) {
    const admins = (await db.sql`SELECT email FROM admin_users ORDER BY id`).map((r) => String(r.email)).join(',');
    const apiKey = process.env.RESEND_API_KEY;
    if (admins && apiKey) {
      const total = items.reduce((s, i) => s + i.count, 0);
      const text = `Lead Exchange: ${total} thing${total === 1 ? '' : 's'} need${total === 1 ? 's' : ''} a look.\n\n` +
        items.map((i) => `- ${i.area}: ${i.count} ${i.detail}\n  ${i.link}`).join('\n') + '\n';
      const html = leadEmailLayout({
        title: 'Lead Exchange: things to check', preheader: esc(`${total} item${total === 1 ? '' : 's'} need a look.`),
        eyebrow: 'Internal: daily check', headline: 'Things to check',
        bodyHtml: `${paragraph('The daily check found these. Nothing has been changed or retried.')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;">
${detailRows(items.map((i) => ({ label: esc(i.area), valueHtml: `<strong>${i.count}</strong> ${esc(i.detail)}` })))}
</table>
${primaryButton(canonicalUrl('/admin'), 'Open admin')}`,
        footerHtml: 'Internal notification for Halo Lead Exchange admins. Sent only on days when something needs a look.',
      });
      try {
        const { error } = await new Resend(apiKey).emails.send({ from: FROM_ADDRESS, to: admins, subject: `[Internal] Lead Exchange: ${total} thing${total === 1 ? '' : 's'} to check`, html, text });
        emailed = !error;
        if (error) console.error('Daily digest email refused', error.message);
      } catch (err) {
        console.error('Daily digest email failed', err instanceof Error ? err.message : err);
      }
    }
  }
  await db.sql`UPDATE ops_digest_runs SET issues = ${items.length}, emailed = ${emailed}, summary = ${JSON.stringify(items)}::jsonb WHERE run_date = ${today}::date`;
  return { ran: true, issues: items.length, emailed };
}
