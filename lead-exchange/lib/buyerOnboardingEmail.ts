// Buyer onboarding emails (Fabien, 2026-12-05): "You're live", one starter pack reminder,
// "Credits added" and "Running low". Rules:
//  - Nothing is sent unless BUYER_ONBOARDING_EMAILS_ENABLED is exactly "true".
//  - Only to ACTIVE buyers. A suspended buyer gets nothing; the dashboard link is only included
//    when someone at the buyer can actually sign in (an enabled buyer user).
//  - Every fact comes from the buyer's record or the recorded package. If a needed fact is missing
//    the email is skipped, never filled with a default.
//  - Nothing here records a payment or adds credits. "Credits added" is only ever sent for a
//    package the owner has recorded after checking Tide.
//  - Duplicates are impossible: buyer_onboarding_emails is unique on (buyer, type, period).
//  - Never throws: an email problem must never undo or block the action that triggered it.
import { Resend } from 'resend';
import { canonicalUrl } from './seo';
import { categoryLabel } from './industries';
import { buyerLiveEmail, creditsAddedEmail, creditsRunningLowEmail, starterPackReminderEmail } from './buyerOnboardingTemplates';
import type { EmailContent } from './emailTemplates';

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };
export type OnboardingEmailType = 'BUYER_LIVE' | 'STARTER_PACK_REMINDER' | 'CREDITS_ADDED' | 'CREDITS_RUNNING_LOW';
export type OnboardingResult = { sent: true } | { sent: false; reason: string };

const FROM_ADDRESS = 'Halo Strategic <hello@halostrategic.com>';
const REPLY_TO = 'hello@halostrategic.com';
export const REMINDER_AFTER_DAYS = 3;
// "You're live" and the starter pack reminder are for NEW buyers only: those activated after these
// emails were switched on in production (5 Dec 2026, 14:02 UTC). An existing buyer (activated
// earlier) never gets them, even if no package has been recorded for them yet (James, 6 Dec).
export const NEW_BUYERS_ACTIVATED_FROM = '2026-12-05T14:00:00Z';
const isNewBuyer = (wentActiveAt: unknown) => !!wentActiveAt && new Date(wentActiveAt as string).getTime() >= Date.parse(NEW_BUYERS_ACTIVATED_FROM);
const LEAD_TYPE_LABEL: Record<string, string> = { VERIFIED_ENQUIRY: 'Verified enquiry', BOOKED_APPOINTMENT: 'Booked appointment' };

export function buyerOnboardingEmailsEnabled(): boolean {
  return process.env.BUYER_ONBOARDING_EMAILS_ENABLED === 'true';
}

function list(value: unknown): string[] {
  const arr = Array.isArray(value) ? value : typeof value === 'string' ? (() => { try { return JSON.parse(value); } catch { return []; } })() : [];
  return (Array.isArray(arr) ? arr : []).map((x) => String(x).trim()).filter(Boolean);
}

/** The buyer's recorded coverage in words, or null if nothing is recorded (then we don't send). */
export function coverageSummary(b: { coverage_type?: unknown; postcodes_covered?: unknown; counties_covered?: unknown }): string | null {
  if (b.coverage_type === 'national') return 'Nationwide';
  const areas = [...list(b.postcodes_covered), ...list(b.counties_covered)];
  return areas.length > 0 ? areas.join(', ') : null;
}

async function dashboardUrlFor(db: Db, buyerId: number): Promise<string | null> {
  const rows = await db.sql`SELECT 1 FROM buyer_users WHERE buyer_id = ${buyerId} AND disabled_at IS NULL LIMIT 1`;
  return rows.length > 0 ? canonicalUrl('/account') : null;
}

async function activeBuyer(db: Db, buyerId: number) {
  const rows = await db.sql`
    SELECT b.*, i.slug AS industry_slug FROM buyers b JOIN industries i ON i.id = b.industry_id WHERE b.id = ${buyerId}`;
  const b = rows[0];
  return b && b.application_status === 'ACTIVE' ? b : null;
}

async function recordAndSend(
  db: Db,
  row: { buyerId: number; emailType: OnboardingEmailType; periodKey: string; packageId: number | null; recipient: string },
  content: EmailContent,
): Promise<OnboardingResult> {
  const inserted = await db.sql`
    INSERT INTO buyer_onboarding_emails (buyer_id, email_type, period_key, buyer_package_id, recipient)
    VALUES (${row.buyerId}, ${row.emailType}, ${row.periodKey}, ${row.packageId}, ${row.recipient})
    ON CONFLICT (buyer_id, email_type, period_key) DO NOTHING
    RETURNING id`;
  if (inserted.length === 0) return { sent: false, reason: 'already sent' };
  const id = inserted[0].id as number;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    await db.sql`UPDATE buyer_onboarding_emails SET status = 'FAILED', error_message = 'RESEND_API_KEY is not configured' WHERE id = ${id}`;
    return { sent: false, reason: 'no email provider configured' };
  }
  try {
    const { data, error } = await new Resend(apiKey).emails.send({
      from: FROM_ADDRESS, replyTo: REPLY_TO, to: row.recipient, subject: content.subject, html: content.html, text: content.text,
    });
    if (error) {
      await db.sql`UPDATE buyer_onboarding_emails SET status = 'FAILED', error_message = ${error.message ?? String(error)} WHERE id = ${id}`;
      return { sent: false, reason: 'provider refused' };
    }
    await db.sql`UPDATE buyer_onboarding_emails SET status = 'SENT', sent_at = now(), provider_message_id = ${data?.id ?? null} WHERE id = ${id}`;
    return { sent: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.sql`UPDATE buyer_onboarding_emails SET status = 'FAILED', outcome_unknown = true, error_message = ${`Outcome unknown: ${message}`} WHERE id = ${id}`;
    return { sent: false, reason: 'outcome unknown' };
  }
}

async function guarded(fn: () => Promise<OnboardingResult>): Promise<OnboardingResult> {
  if (!buyerOnboardingEmailsEnabled()) return { sent: false, reason: 'disabled' };
  try {
    return await fn();
  } catch (err) {
    console.error('Buyer onboarding email failed', err);
    return { sent: false, reason: 'error' };
  }
}

/**
 * "You're live". Called when the owner activates a buyer and when the owner saves the starter
 * pack, so it goes out as soon as both are true, once. Only for a new buyer: never once any
 * package has been recorded (existing buyers already have their credits).
 */
export function sendBuyerLive(db: Db, buyerId: number): Promise<OnboardingResult> {
  return guarded(async () => {
    const b = await activeBuyer(db, buyerId);
    if (!b) return { sent: false, reason: 'buyer is not active' };
    if (!isNewBuyer(b.went_active_at)) return { sent: false, reason: 'existing buyer (activated before onboarding emails)' };
    if (!b.starter_pack_payment_url) return { sent: false, reason: 'no starter pack set' };
    if (b.agreed_price_per_lead === null || !b.exclusivity_arrangement) return { sent: false, reason: 'commercial terms incomplete' };
    const coverage = coverageSummary(b);
    if (!coverage) return { sent: false, reason: 'no coverage recorded' };
    const pkgs = await db.sql`SELECT 1 FROM buyer_packages WHERE buyer_id = ${buyerId} LIMIT 1`;
    if (pkgs.length > 0) return { sent: false, reason: 'buyer already has a package' };
    const content = buyerLiveEmail({
      contactName: String(b.contact_name), companyName: String(b.company_name), reference: String(b.application_reference),
      serviceLabel: categoryLabel(b.industry_slug as string), pricePerLead: b.agreed_price_per_lead as string,
      currency: String(b.agreed_currency ?? 'GBP'), arrangement: b.exclusivity_arrangement as 'exclusive' | 'shared', coverage,
      weeklyCapacity: (b.agreed_weekly_capacity as number | null) ?? null,
      starterPack: { leads: Number(b.starter_pack_leads), amount: b.starter_pack_amount as string, paymentUrl: String(b.starter_pack_payment_url) },
      dashboardUrl: await dashboardUrlFor(db, buyerId),
    });
    return recordAndSend(db, { buyerId, emailType: 'BUYER_LIVE', periodKey: 'once', packageId: null, recipient: String(b.contact_email) }, content);
  });
}

/**
 * One reminder, REMINDER_AFTER_DAYS after "You're live" went out, only while no package has been
 * recorded. Run by the scheduled function. The package check happens again for each buyer right
 * before sending, so a package recorded a moment earlier always stops it.
 */
export async function sendStarterPackReminders(db: Db): Promise<{ sent: number; skipped: number }> {
  let sent = 0, skipped = 0;
  if (!buyerOnboardingEmailsEnabled()) return { sent, skipped };
  const due = await db.sql`
    SELECT e.buyer_id FROM buyer_onboarding_emails e JOIN buyers b ON b.id = e.buyer_id
     WHERE e.email_type = 'BUYER_LIVE' AND e.status = 'SENT'
       AND e.sent_at <= now() - make_interval(days => ${REMINDER_AFTER_DAYS})
       AND b.application_status = 'ACTIVE' AND b.starter_pack_payment_url IS NOT NULL
       AND b.went_active_at >= ${NEW_BUYERS_ACTIVATED_FROM}::timestamptz
       AND NOT EXISTS (SELECT 1 FROM buyer_packages p WHERE p.buyer_id = e.buyer_id)
       AND NOT EXISTS (SELECT 1 FROM buyer_onboarding_emails r WHERE r.buyer_id = e.buyer_id AND r.email_type = 'STARTER_PACK_REMINDER')
     ORDER BY e.buyer_id LIMIT 50`;
  for (const d of due) {
    const r = await sendStarterPackReminder(db, d.buyer_id as number);
    if (r.sent) sent++; else skipped++;
  }
  return { sent, skipped };
}

export function sendStarterPackReminder(db: Db, buyerId: number): Promise<OnboardingResult> {
  return guarded(async () => {
    const b = await activeBuyer(db, buyerId);
    if (!b) return { sent: false, reason: 'buyer is not active' };
    if (!isNewBuyer(b.went_active_at)) return { sent: false, reason: 'existing buyer (activated before onboarding emails)' };
    if (!b.starter_pack_payment_url) return { sent: false, reason: 'no starter pack set' };
    const pkgs = await db.sql`SELECT 1 FROM buyer_packages WHERE buyer_id = ${buyerId} LIMIT 1`;
    if (pkgs.length > 0) return { sent: false, reason: 'package already recorded' };
    const live = await db.sql`SELECT 1 FROM buyer_onboarding_emails WHERE buyer_id = ${buyerId} AND email_type = 'BUYER_LIVE' AND status = 'SENT'
                                AND sent_at <= now() - make_interval(days => ${REMINDER_AFTER_DAYS})`;
    if (live.length === 0) return { sent: false, reason: 'not due yet' };
    const content = starterPackReminderEmail({
      contactName: String(b.contact_name), reference: String(b.application_reference), currency: String(b.agreed_currency ?? 'GBP'),
      starterPack: { leads: Number(b.starter_pack_leads), amount: b.starter_pack_amount as string, paymentUrl: String(b.starter_pack_payment_url) },
    });
    return recordAndSend(db, { buyerId, emailType: 'STARTER_PACK_REMINDER', periodKey: 'once', packageId: null, recipient: String(b.contact_email) }, content);
  });
}

/**
 * "Credits added", after the owner records a package (which the route only allows with a Tide
 * reference, after checking the payment). Skipped for a £0 internal test package, and for a
 * pre-ledger package whose credits were all used before it was recorded.
 */
export function sendCreditsAdded(db: Db, packageId: number): Promise<OnboardingResult> {
  return guarded(async () => {
    const rows = await db.sql`
      SELECT p.id, p.buyer_id, p.amount_paid, p.currency, p.leads_included, p.opening_leads_used, p.paid_at, p.expires_at,
             p.lead_type, p.verified_at
        FROM buyer_packages p WHERE p.id = ${packageId}`;
    const p = rows[0];
    if (!p) return { sent: false, reason: 'package not found' };
    if (!p.verified_at) return { sent: false, reason: 'payment not verified' };
    if (Number(p.amount_paid) <= 0) return { sent: false, reason: 'internal £0 package' };
    const credits = Number(p.leads_included) - Number(p.opening_leads_used ?? 0);
    if (credits <= 0) return { sent: false, reason: 'no credits to add' };
    const buyerId = p.buyer_id as number;
    const b = await activeBuyer(db, buyerId);
    if (!b) return { sent: false, reason: 'buyer is not active' };
    const content = creditsAddedEmail({
      contactName: String(b.contact_name), reference: String(b.application_reference), credits,
      leadTypeLabel: LEAD_TYPE_LABEL[p.lead_type as string] ?? String(p.lead_type), amountPaid: p.amount_paid as string,
      currency: String(p.currency ?? 'GBP'), paidOn: p.paid_at as string, expiresAt: (p.expires_at as string | null) ?? null,
      dashboardUrl: await dashboardUrlFor(db, buyerId),
    });
    return recordAndSend(db, { buyerId, emailType: 'CREDITS_ADDED', periodKey: String(packageId), packageId, recipient: String(b.contact_email) }, content);
  });
}

/**
 * "Running low", when a credit has just been spent and the buyer has exactly one usable credit of
 * that lead type left. Once per top-up: the period is keyed to the buyer's newest package of that
 * type, so the next notice can only come after another package is recorded.
 */
export function sendCreditsRunningLowIfNeeded(db: Db, buyerId: number, leadType = 'VERIFIED_ENQUIRY'): Promise<OnboardingResult> {
  return guarded(async () => {
    const bal = await db.sql`
      SELECT coalesce(sum(credits_remaining) FILTER (WHERE NOT expired), 0)::int AS remaining, max(buyer_package_id) AS newest
        FROM package_balances WHERE buyer_id = ${buyerId} AND lead_type = ${leadType}`;
    const remaining = Number(bal[0]?.remaining ?? 0);
    if (bal[0]?.newest == null) return { sent: false, reason: 'no packages' };
    if (remaining !== 1) return { sent: false, reason: `balance is ${remaining}` };
    const paid = await db.sql`SELECT 1 FROM buyer_packages WHERE buyer_id = ${buyerId} AND lead_type = ${leadType} AND amount_paid > 0 LIMIT 1`;
    if (paid.length === 0) return { sent: false, reason: 'internal £0 packages only' };
    const b = await activeBuyer(db, buyerId);
    if (!b) return { sent: false, reason: 'buyer is not active' };
    const price = leadType === 'BOOKED_APPOINTMENT' ? b.agreed_price_per_appointment : b.agreed_price_per_lead;
    const content = creditsRunningLowEmail({
      contactName: String(b.contact_name), reference: String(b.application_reference),
      leadTypeLabel: LEAD_TYPE_LABEL[leadType] ?? leadType, remaining,
      pricePerLead: (price as string | null) ?? null, currency: String(b.agreed_currency ?? 'GBP'),
      dashboardUrl: await dashboardUrlFor(db, buyerId),
    });
    return recordAndSend(db, { buyerId, emailType: 'CREDITS_RUNNING_LOW', periodKey: `${leadType}:${bal[0].newest}`, packageId: null, recipient: String(b.contact_email) }, content);
  });
}

/** Entry point for the hourly scheduled function. Does nothing while the switch is off. */
export async function runScheduledOnboardingReminders(getDb: () => Db): Promise<Response> {
  if (!buyerOnboardingEmailsEnabled()) return Response.json({ skipped: 'NOT_ENABLED' });
  try {
    const summary = await sendStarterPackReminders(getDb());
    console.log('buyer-onboarding-reminders', JSON.stringify(summary));
    return Response.json(summary);
  } catch (err) {
    console.error('buyer-onboarding-reminders failed', err instanceof Error ? err.message : 'unknown');
    return Response.json({ error: 'Failed.' }, { status: 500 });
  }
}
