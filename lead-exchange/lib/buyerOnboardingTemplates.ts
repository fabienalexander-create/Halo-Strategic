// The four buyer onboarding emails (Fabien, 2026-12-05). Every figure in them comes from the
// buyer's own recorded agreement or package: price, arrangement, coverage, starter pack, credits
// and expiry. Nothing is defaulted or invented; if a fact is missing the caller does not send.
// General statements only repeat the published Buyer Terms (section 6A) and replacement policy.
import type { EmailContent } from './emailTemplates';
import { LEAD_REPLACEMENT_POLICY_URL, detailRows, leadEmailLayout, link, paragraph, primaryButton, signOff, smallNote, stepList } from './leadEmailLayout';

const FOOTER = 'Halo Lead Exchange is part of Halo Strategic. You are receiving this because you are an approved buyer.';

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function money(amount: number | string, currency = 'GBP'): string {
  const n = Number(amount);
  const symbol = currency === 'GBP' ? '£' : `${currency} `;
  return `${symbol}${Number.isInteger(n) ? n.toLocaleString('en-GB') : n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function longDate(d: string | Date): string {
  return new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
}

const table = (rows: Parameters<typeof detailRows>[0]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 4px;border-collapse:collapse;">\n${detailRows(rows)}\n</table>`;

export interface BuyerLiveParams {
  contactName: string;
  companyName: string;
  reference: string;
  serviceLabel: string;
  pricePerLead: number | string;
  currency: string;
  arrangement: 'exclusive' | 'shared';
  coverage: string; // already summarised from the buyer's record, e.g. "LU1, LU2, MK9" or "Nationwide"
  weeklyCapacity: number | null;
  starterPack: { leads: number; amount: number | string; paymentUrl: string };
  dashboardUrl: string | null; // null when nobody at the buyer can sign in yet
}

export function buyerLiveEmail(p: BuyerLiveParams): EmailContent {
  const pack = `${p.starterPack.leads} verified enquiries for ${money(p.starterPack.amount, p.currency)}`;
  const arrangement = p.arrangement === 'exclusive' ? 'Exclusive (each lead goes to you only)' : 'Shared';
  const rows = [
    { label: 'Account', valueHtml: `<strong>${esc(p.companyName)}</strong> · ${esc(p.reference)}` },
    { label: 'Service', valueHtml: esc(p.serviceLabel) },
    { label: 'Price per lead', valueHtml: `<strong>${esc(money(p.pricePerLead, p.currency))}</strong>` },
    { label: 'Arrangement', valueHtml: esc(arrangement) },
    { label: 'Your areas', valueHtml: esc(p.coverage) },
    ...(p.weeklyCapacity ? [{ label: 'Up to', valueHtml: `${p.weeklyCapacity} leads a week` }] : []),
    { label: 'Starter pack', valueHtml: `<strong>${esc(pack)}</strong>` },
  ];
  const steps = [
    `Pay for your starter pack using your personal payment link below.`,
    `We check the payment and add ${p.starterPack.leads} credits to your account. You'll get an email when they're added.`,
    `As leads come in for your areas, each one delivered to you uses one credit.`,
  ];
  const textRows = `Account: ${p.companyName} (${p.reference})
Service: ${p.serviceLabel}
Price per lead: ${money(p.pricePerLead, p.currency)}
Arrangement: ${arrangement}
Your areas: ${p.coverage}${p.weeklyCapacity ? `\nUp to: ${p.weeklyCapacity} leads a week` : ''}
Starter pack: ${pack}`;
  return {
    subject: `You're live on Halo Lead Exchange: start with your ${p.starterPack.leads}-lead pack`,
    text: `Hi ${p.contactName},

Your Halo Lead Exchange account is now active. Here's what we agreed:

${textRows}

How to get your first leads:
1. ${steps[0]}
   ${p.starterPack.paymentUrl}
2. ${steps[1]}
3. ${steps[2]}

Starter pack credits last six months from the date we verify your payment.${p.dashboardUrl ? `

You can see your credits, leads and history at any time in your dashboard: ${p.dashboardUrl}` : ''}

If a lead turns out to be invalid, see the Lead Replacement Policy: ${LEAD_REPLACEMENT_POLICY_URL}

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: "You're live on Halo Lead Exchange",
      preheader: esc(`Your account is active. Start with your ${pack} starter pack.`),
      eyebrow: 'Account active',
      headline: "You're live",
      badgeText: esc(p.reference),
      bodyHtml: `${paragraph(`Hi ${esc(p.contactName)},`)}
${paragraph("Your Halo Lead Exchange account is now active. Here's what we agreed:")}
${table(rows)}
${paragraph('<strong>How to get your first leads</strong>')}
${stepList(steps.map(esc))}
${primaryButton(esc(p.starterPack.paymentUrl), `Pay for your starter pack (${esc(money(p.starterPack.amount, p.currency))})`)}
${smallNote('Starter pack credits last six months from the date we verify your payment.')}
${p.dashboardUrl ? paragraph(`You can see your credits, leads and history at any time in ${link(esc(p.dashboardUrl), 'your dashboard')}.`) : ''}
${smallNote(`If a lead turns out to be invalid, see the ${link(LEAD_REPLACEMENT_POLICY_URL, 'Lead Replacement Policy')}.`)}
${signOff()}`,
      footerHtml: FOOTER,
    }),
  };
}

export function starterPackReminderEmail(p: { contactName: string; reference: string; currency: string; starterPack: { leads: number; amount: number | string; paymentUrl: string } }): EmailContent {
  const pack = `${p.starterPack.leads} verified enquiries for ${money(p.starterPack.amount, p.currency)}`;
  return {
    subject: 'Your starter pack is ready when you are',
    text: `Hi ${p.contactName},

Just a reminder that your Halo Lead Exchange account is active, and leads start once your starter pack is in place: ${pack}.

You can pay here: ${p.starterPack.paymentUrl}

Once we've checked the payment, we'll add your credits and let you know. If anything's unclear or you'd like to change something, just reply to this email.

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: 'Your starter pack is ready when you are',
      preheader: esc(`Leads start once your starter pack is in place: ${pack}.`),
      eyebrow: 'Starter pack',
      headline: 'Ready when you are',
      badgeText: esc(p.reference),
      bodyHtml: `${paragraph(`Hi ${esc(p.contactName)},`)}
${paragraph(`Just a reminder that your account is active, and leads start once your starter pack is in place: <strong>${esc(pack)}</strong>.`)}
${primaryButton(esc(p.starterPack.paymentUrl), `Pay for your starter pack (${esc(money(p.starterPack.amount, p.currency))})`)}
${paragraph("Once we've checked the payment, we'll add your credits and let you know. If anything's unclear or you'd like to change something, just reply to this email.")}
${signOff()}`,
      footerHtml: FOOTER,
    }),
  };
}

export function creditsAddedEmail(p: {
  contactName: string; reference: string; credits: number; leadTypeLabel: string;
  amountPaid: number | string; currency: string; paidOn: string | Date; expiresAt: string | Date | null; dashboardUrl: string | null;
}): EmailContent {
  const expiry = p.expiresAt ? longDate(p.expiresAt) : 'No expiry';
  const expiryNote = p.expiresAt
    ? `These credits expire on ${longDate(p.expiresAt)}. Any still unused then are refunded under the Buyer Terms.`
    : 'These credits were bought before our credits system went live, so they have no expiry date.';
  return {
    subject: `${p.credits} credit${p.credits === 1 ? '' : 's'} added to your Halo Lead Exchange account`,
    text: `Hi ${p.contactName},

We've checked your payment and added your credits.

Credits added: ${p.credits} (${p.leadTypeLabel})
Payment: ${money(p.amountPaid, p.currency)}, paid ${longDate(p.paidOn)}
Expires: ${expiry}

${expiryNote} Each lead delivered to you uses one credit, and we'll email you as each one arrives.${p.dashboardUrl ? `

Your dashboard: ${p.dashboardUrl}` : ''}

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: 'Credits added to your account',
      preheader: esc(`${p.credits} credits are now on your account.`),
      eyebrow: 'Credits added',
      headline: `${p.credits} credit${p.credits === 1 ? '' : 's'} added`,
      badgeText: esc(p.reference),
      bodyHtml: `${paragraph(`Hi ${esc(p.contactName)},`)}
${paragraph("We've checked your payment and added your credits.")}
${table([
  { label: 'Credits added', valueHtml: `<strong>${p.credits}</strong> (${esc(p.leadTypeLabel)})` },
  { label: 'Payment', valueHtml: `${esc(money(p.amountPaid, p.currency))}, paid ${esc(longDate(p.paidOn))}` },
  { label: 'Expires', valueHtml: esc(expiry) },
])}
${paragraph(`${esc(expiryNote)} Each lead delivered to you uses one credit, and we'll email you as each one arrives.`)}
${p.dashboardUrl ? primaryButton(esc(p.dashboardUrl), 'Open your dashboard') : ''}
${signOff()}`,
      footerHtml: FOOTER,
    }),
  };
}

export function creditsRunningLowEmail(p: {
  contactName: string; reference: string; leadTypeLabel: string; remaining: number;
  pricePerLead: number | string | null; currency: string; dashboardUrl: string | null;
}): EmailContent {
  // Buyer Terms 6A.3: once prepaid credits are used, the buyer moves to pay-per-lead at their
  // agreed price (preview first, pay only for leads they accept). So nothing stops; we say what
  // happens next and offer another pack, without inventing a price for one.
  const after = p.pricePerLead !== null
    ? `When it's used, you move to pay-per-lead at your agreed ${money(p.pricePerLead, p.currency)} per lead: you'll see a preview of each lead and pay only for the ones you accept.`
    : "When it's used, you move to pay-per-lead at your agreed price: you'll see a preview of each lead and pay only for the ones you accept.";
  const pack = "If you'd rather buy another prepaid pack instead, just reply to this email.";
  return {
    subject: `${p.remaining} credit left on your Halo Lead Exchange account`,
    text: `Hi ${p.contactName},

You have ${p.remaining} ${p.leadTypeLabel.toLowerCase()} credit left.

${after}

${pack}${p.dashboardUrl ? `

Your dashboard: ${p.dashboardUrl}` : ''}

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: 'Your credits are running low',
      preheader: esc(`You have ${p.remaining} credit left.`),
      eyebrow: 'Credits running low',
      headline: `${p.remaining} credit left`,
      badgeText: esc(p.reference),
      bodyHtml: `${paragraph(`Hi ${esc(p.contactName)},`)}
${paragraph(`You have <strong>${p.remaining} ${esc(p.leadTypeLabel.toLowerCase())} credit</strong> left.`)}
${paragraph(esc(after))}
${paragraph(esc(pack))}
${p.dashboardUrl ? primaryButton(esc(p.dashboardUrl), 'See your balance') : ''}
${signOff()}`,
      footerHtml: FOOTER,
    }),
  };
}
