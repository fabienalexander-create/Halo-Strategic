import { LEAD_REPLACEMENT_POLICY_URL, detailRows, leadEmailLayout, link, paragraph, primaryButton, signOff, smallNote, stepList } from './leadEmailLayout';
import { canonicalUrl } from './seo';

const PRIVACY_POLICY_URL = canonicalUrl('/privacy-policy');
const APPLICANT_FOOTER = 'Halo Lead Exchange is part of Halo Strategic. You are receiving this because you applied to become a buyer.';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface AppointmentDetails {
  scheduledAt: string | Date;
  kind: 'IN_PERSON' | 'PHONE' | 'VIDEO';
  locationNotes?: string | null;
}

const APPOINTMENT_KIND: Record<AppointmentDetails['kind'], string> = { IN_PERSON: 'in person', PHONE: 'by phone', VIDEO: 'by video call' };

// "Tuesday 2 December 2026, 10:00 (in person)" in UK time, whatever the server's own clock zone.
export function formatAppointment(a: AppointmentDetails): string {
  const when = new Date(a.scheduledAt).toLocaleString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
  }).replace(' at ', ', ');
  return `${when} (${APPOINTMENT_KIND[a.kind]})`;
}

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

// The postal address is a CONFIGURATION PLACEHOLDER. Fabien has confirmed the business/legal
// identity is "Halo Strategic", but not yet the exact legally applicable UK postal address -- it
// must be the correct registered/legally applicable address, not simply one associated with the
// brand, and he asked that it be confirmed before anything goes to production. Nothing here invents
// one. Once HALO_STRATEGIC_POSTAL_ADDRESS is set as an environment variable, it appears in every
// nurture email footer automatically, with no further code change.
function footerAddressLine(): string {
  return (
    process.env.HALO_STRATEGIC_POSTAL_ADDRESS?.trim() ||
    '[Postal address not yet configured — set HALO_STRATEGIC_POSTAL_ADDRESS before sending in production]'
  );
}

// Shared footer for the five-email prospect nurture sequence: legal/business identity, the postal
// address placeholder above, why the recipient is getting this, and an unsubscribe link -- plus the
// List-Unsubscribe / List-Unsubscribe-Post headers (RFC 8058) that let mail clients render a native
// one-click "Unsubscribe" button without the recipient having to open the email at all. This is
// deliberately the ONLY unsubscribe surface for the bounded introductory sequence; it says nothing
// about "marketing" because withdrawing from this sequence and withdrawing optional ongoing
// marketing consent are two separate permissions (see lib/prospectUnsubscribe.ts) -- this link
// only ever stops the bounded sequence itself.
function prospectFooter(unsubscribeUrl: string): { html: string; text: string; headers: Record<string, string> } {
  const address = footerAddressLine();
  return {
    text: `

--
Halo Strategic
${address}

You're receiving this because you registered interest in the Halo Lead Exchange. This is part of a bounded series of up to 5 emails.
Unsubscribe from this series: ${unsubscribeUrl}`,
    // Rendered inside the branded layout's footer row (leadEmailLayout footerHtml).
    html: `Halo Strategic<br>${escapeHtml(address)}<br><br>
You're receiving this because you registered interest in the Halo Lead Exchange. This is part of a bounded series of up to 5 emails.<br>
<a href="${unsubscribeUrl}" style="color:#44546A;text-decoration:underline;">Unsubscribe from this series</a>`,
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

// Wording is Fabien's, verbatim -- not paraphrased or extended here.
export function applicationReceivedEmail(contactName: string): EmailContent {
  const name = escapeHtml(contactName);
  return {
    subject: "We've received your Halo Lead Exchange application",
    text: `Hi ${contactName},

Thanks for applying to join the Halo Strategic Lead Exchange.

We've received your application and our team will review your business details, service areas and requirements.

We'll be in touch with the next steps shortly.

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: "We've received your Halo Lead Exchange application",
      preheader: "Thanks for applying to join the Halo Strategic Lead Exchange.",
      eyebrow: 'Application received',
      headline: "We've received your application",
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph('Thanks for applying to join the Halo Strategic Lead Exchange.')}
${paragraph("We've received your application and our team will review your business details, service areas and requirements.")}
${paragraph("We'll be in touch with the next steps shortly.")}
${signOff()}`,
      footerHtml: APPLICANT_FOOTER,
    }),
  };
}

// Internal notification to admin_users -- never sent to the applicant. Deliberately minimal:
// just enough to prompt a login and review, not a substitute for actually reading the
// application in /admin/applications/[reference].
export function adminNewApplicationEmail(params: {
  companyName: string;
  contactName: string;
  industryLabel: string;
  applicationReference: string;
}): EmailContent {
  const company = escapeHtml(params.companyName);
  const contact = escapeHtml(params.contactName);
  const industry = escapeHtml(params.industryLabel);
  const reference = escapeHtml(params.applicationReference);
  return {
    subject: `New ${params.industryLabel} buyer application: ${params.companyName}`,
    text: `A new buyer application has been submitted.

Company: ${params.companyName}
Contact: ${params.contactName}
Industry: ${params.industryLabel}
Application reference: ${params.applicationReference}

Review it in the admin panel under Applications.`,
    html: `<p>A new buyer application has been submitted.</p>
<p>
Company: ${company}<br>
Contact: ${contact}<br>
Industry: ${industry}<br>
Application reference: ${reference}
</p>
<p>Review it in the admin panel under Applications.</p>`,
  };
}

// First part of a UK postcode only (e.g. 'SW1A' from 'SW1A 1AA') -- the "general location" the
// marketing pages (spray-foam-removal, solar-battery, roofing) promise in the pre-payment
// preview. Never the full postcode -- that's homeowner contact detail, released only after
// payment (or package cover) via leadUnlockedEmail below.
function outwardPostcode(postcode: string): string {
  return postcode.trim().split(/\s+/)[0] || postcode;
}

// Sent to the buyer when an allocation is created. Deliberately carries no homeowner contact
// detail -- only what the marketing pages already promise pre-payment (area, property type,
// service requirement) -- same redaction boundary as leads.homeowner_contact's own "never exposed
// pre-payment" comment in the schema.
// Postgres NUMERIC columns (agreed_price, agreed_price_per_lead) arrive from the database driver
// as strings, e.g. "65.00", not numbers. Found 2026-11-19 by the real-database allocation test:
// calling .toFixed on that string threw, so every pay-per-lead offer email failed. Accept both.
export function formatPrice(price: number | string | null | undefined): string {
  if (price === null || price === undefined || price === '') return '';
  const n = Number(price);
  return Number.isFinite(n) ? n.toFixed(2) : '';
}

// Stage 5: a "see it in your dashboard" line on buyer lead emails, only when the caller passes a
// dashboard URL (i.e. someone at the buyer can actually sign in).
function dashboardText(url?: string | null): string {
  return url ? `\n\nYou can also see this lead, your credits and your history in your dashboard: ${url}` : '';
}
function dashboardHtml(url?: string | null): string {
  return url ? `\n${smallNote(`You can also see this lead, your credits and your history in ${link(escapeHtml(url), 'your dashboard')}.`)}` : '';
}

export function leadOfferEmail(params: {
  leadReference: string;
  industryLabel: string;
  postcode: string;
  propertyType: string;
  serviceRequirement: string;
  currency: string;
  price: number | string | null; // null when packageCovered
  packageCovered: boolean;
  paymentReference: string | null; // quote this when paying; null when packageCovered
  replacementForReference?: string | null; // set when this lead is a free replacement for an earlier one
  appointment?: AppointmentDetails | null; // set for a booked-appointment lead
  paymentLink?: string | null; // a Tide payment link, possibly shared across a buyer's leads, so the reference is always shown with it (2026-11-19); falls back to bank transfer + reference
  dashboardUrl?: string | null; // stage 5: only when someone at the buyer can sign in
}): EmailContent {
  const reference = escapeHtml(params.leadReference);
  const industry = escapeHtml(params.industryLabel);
  const area = escapeHtml(outwardPostcode(params.postcode));
  const propertyType = escapeHtml(params.propertyType);
  const serviceRequirement = escapeHtml(params.serviceRequirement);

  const replacementFor = params.replacementForReference ?? null;
  const paymentText = replacementFor
    ? `This lead is a free replacement for ${replacementFor}, so no payment is needed. We'll confirm once it's released.`
    : params.packageCovered
    ? `This lead is covered by your package, so no payment is needed. We'll confirm once it's released.`
    : params.paymentLink
      ? `Price: ${params.currency} ${formatPrice(params.price)}
To release the homeowner's contact details, pay using this link: ${params.paymentLink}
Please quote payment reference ${params.paymentReference} with your payment so we can match it to this lead.
We'll confirm by email once your payment is verified.`
      : `Price: ${params.currency} ${formatPrice(params.price)}
To release the homeowner's contact details, pay by bank transfer and quote reference ${params.paymentReference} so we can match your payment. We'll confirm by email once it's verified.`;
  const priceHtml = replacementFor
    ? `Free replacement for ${escapeHtml(replacementFor)}`
    : params.packageCovered
    ? 'Covered by your package'
    : `<strong>${escapeHtml(params.currency)} ${escapeHtml(formatPrice(params.price))}</strong>`;
  const paymentReferenceHtml = `<strong>${escapeHtml(params.paymentReference ?? '')}</strong>`;
  const paymentHtml = replacementFor
    ? paragraph(`This lead replaces ${escapeHtml(replacementFor)} at no charge. We'll email the homeowner's details once it's released.`)
    : params.packageCovered
    ? paragraph(`This lead is covered by your package, so no payment is needed. We'll email the homeowner's details once it's released.`)
    : params.paymentLink
      ? `${primaryButton(escapeHtml(params.paymentLink), 'Pay &amp; unlock this lead')}
${paragraph(`Please quote payment reference ${paymentReferenceHtml} with your payment so we can match it to this lead. We'll email the homeowner's full details as soon as your payment is verified.`)}
${smallNote(`Button not working? Use this link: ${link(escapeHtml(params.paymentLink), escapeHtml(params.paymentLink))}`)}`
      : paragraph(`To release the homeowner's contact details, pay by bank transfer and quote reference ${paymentReferenceHtml} so we can match your payment. We'll email the details as soon as it's verified.`);

  return {
    subject: params.appointment
      ? `New ${params.industryLabel} booked appointment available: ${params.leadReference}`
      : `New ${params.industryLabel} lead available: ${params.leadReference}`,
    text: `Hi,

${params.appointment ? 'A new booked appointment is available for you.' : 'A new lead is available for you.'}

Reference: ${params.leadReference}
Industry: ${params.industryLabel}
Area: ${outwardPostcode(params.postcode)}
Property type: ${params.propertyType}
Service required: ${params.serviceRequirement}${params.appointment ? `
Appointment: ${formatAppointment(params.appointment)}` : ''}

${paymentText}${dashboardText(params.dashboardUrl)}

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: `New ${industry} lead available`,
      preheader: `${industry} lead in ${area}. See the preview and unlock the homeowner's details.`,
      eyebrow: params.appointment ? 'New booked appointment' : 'New lead available',
      headline: industry,
      badgeText: `Ref ${reference}`,
      bodyHtml: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;">
${detailRows([
  { label: 'Area', valueHtml: area },
  { label: 'Property type', valueHtml: propertyType },
  { label: 'Service required', valueHtml: serviceRequirement },
  ...(params.appointment ? [{ label: 'Appointment', valueHtml: `<strong>${escapeHtml(formatAppointment(params.appointment))}</strong>` }] : []),
  { label: 'Contact', valueHtml: '•••• •••• · 07•••', mono: true },
  { label: 'Price', valueHtml: priceHtml },
])}
</table>
${smallNote('Contact details are released once the lead is paid for and verified.')}
${paymentHtml}${dashboardHtml(params.dashboardUrl)}`,
    }),
  };
}

// Internal copy of leadOfferEmail, to the admin mailbox -- same redaction boundary (no homeowner
// contact detail yet), plus which buyer it went to, since the buyer-facing email doesn't name
// Halo Strategic's own records.
export function internalOfferCopyEmail(params: {
  leadReference: string;
  companyName: string;
  industryLabel: string;
  postcode: string;
  price: number | string | null;
  packageCovered: boolean;
  replacementForReference?: string | null;
  appointment?: AppointmentDetails | null;
}): EmailContent {
  const reference = escapeHtml(params.leadReference);
  const company = escapeHtml(params.companyName);
  const industry = escapeHtml(params.industryLabel);
  const appointmentLine = params.appointment ? formatAppointment(params.appointment) : null;
  const area = escapeHtml(outwardPostcode(params.postcode));
  const priceLine = params.replacementForReference
    ? `Free replacement for ${params.replacementForReference} (no payment due)`
    : params.packageCovered ? 'Package-covered (no payment due)' : `${formatPrice(params.price)} (awaiting verified payment)`;
  return {
    subject: `[Internal] Lead ${params.leadReference} offered to ${params.companyName}`,
    text: `Lead ${params.leadReference} (${params.industryLabel}, ${outwardPostcode(params.postcode)}) was offered to ${params.companyName}.

Price: ${priceLine}${appointmentLine ? `
Appointment: ${appointmentLine}` : ''}`,
    html: `<p>Lead ${reference} (${industry}, ${area}) was offered to ${company}.</p>
<p>Price: ${escapeHtml(priceLine)}</p>${appointmentLine ? `
<p>Appointment: ${escapeHtml(appointmentLine)}</p>` : ''}`,
  };
}

// Sent to the buyer once an allocation is released (paid and verified, or package-covered, with
// an un-withdrawn homeowner confirmation) -- the only point homeowner contact detail is ever
// emailed to a buyer. Only ever called after allocation_release_check has already passed at the
// database layer (see lib/leadDeliveryEmail.ts); this template itself does no gating.
export function leadUnlockedEmail(params: {
  leadReference: string;
  industryLabel: string;
  homeownerName: string;
  phone: string;
  email: string;
  postcode: string;
  propertyType: string;
  serviceRequirement: string;
  appointment?: AppointmentDetails | null;
  dashboardUrl?: string | null; // stage 5: only when someone at the buyer can sign in
}): EmailContent {
  const reference = escapeHtml(params.leadReference);
  const industry = escapeHtml(params.industryLabel);
  const name = escapeHtml(params.homeownerName);
  const phone = escapeHtml(params.phone);
  const email = escapeHtml(params.email);
  const postcode = escapeHtml(params.postcode);
  const propertyType = escapeHtml(params.propertyType);
  const serviceRequirement = escapeHtml(params.serviceRequirement);
  return {
    subject: `Lead ${params.leadReference} unlocked -- contact details enclosed`,
    text: `Hi,

Lead ${params.leadReference} is now unlocked. Here are the homeowner's details:

Name: ${params.homeownerName}
Phone: ${params.phone}
Email: ${params.email}
Postcode: ${params.postcode}
Property type: ${params.propertyType}
Service required: ${params.serviceRequirement}
Industry: ${params.industryLabel}${params.appointment ? `
Appointment: ${formatAppointment(params.appointment)}${params.appointment.locationNotes ? ` -- ${params.appointment.locationNotes}` : ''}` : ''}

${params.appointment
  ? "The homeowner is expecting you at the time above. If they cancel or don't attend and it can't be rearranged, tell us within 48 hours: see the Lead Replacement Policy."
  : "Please contact the homeowner promptly. If you're unable to reach them, see the Lead Replacement Policy for what to do next."}${dashboardText(params.dashboardUrl)}

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: `Lead ${reference} unlocked`,
      preheader: `Your ${industry} lead is unlocked. The homeowner's contact details are inside.`,
      eyebrow: 'Lead unlocked',
      headline: industry,
      badgeText: `Ref ${reference}`,
      bodyHtml: `${paragraph(params.appointment ? "Here are the homeowner's details and your appointment." : "Here are the homeowner's details. Please contact them promptly.")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;">
${detailRows([
  { label: 'Name', valueHtml: `<strong>${name}</strong>` },
  { label: 'Phone', valueHtml: link(`tel:${escapeHtml(params.phone.replace(/[^\d+]/g, ''))}`, phone) },
  { label: 'Email', valueHtml: link(`mailto:${email}`, email) },
  { label: 'Postcode', valueHtml: postcode },
  { label: 'Property type', valueHtml: propertyType },
  { label: 'Service required', valueHtml: serviceRequirement },
  ...(params.appointment ? [
    { label: 'Appointment', valueHtml: `<strong>${escapeHtml(formatAppointment(params.appointment))}</strong>` },
    ...(params.appointment.locationNotes ? [{ label: 'Where', valueHtml: escapeHtml(params.appointment.locationNotes) }] : []),
  ] : []),
])}
</table>
${params.appointment
  ? smallNote(`If the homeowner cancels or doesn't attend and it can't be rearranged, tell us within 48 hours. See the ${link(LEAD_REPLACEMENT_POLICY_URL, 'Lead Replacement Policy')}.`)
  : smallNote(`Can't reach them? See the ${link(LEAD_REPLACEMENT_POLICY_URL, 'Lead Replacement Policy')} for what to do next.`)}${dashboardHtml(params.dashboardUrl)}`,
    }),
  };
}

// Internal copy of leadUnlockedEmail, to the admin mailbox -- same full detail, plus which buyer
// received it and how the release was earned (paid vs package-covered), for the audit trail.
export function internalReleaseCopyEmail(params: {
  leadReference: string;
  companyName: string;
  homeownerName: string;
  phone: string;
  email: string;
  postcode: string;
  packageCovered: boolean;
  replacementForReference?: string | null;
  appointment?: AppointmentDetails | null;
}): EmailContent {
  const reference = escapeHtml(params.leadReference);
  const company = escapeHtml(params.companyName);
  const name = escapeHtml(params.homeownerName);
  const appointmentLine = params.appointment ? formatAppointment(params.appointment) : null;
  const phone = escapeHtml(params.phone);
  const email = escapeHtml(params.email);
  const postcode = escapeHtml(params.postcode);
  const releaseBasis = params.replacementForReference
    ? `free replacement for ${params.replacementForReference}`
    : params.packageCovered ? 'package-covered' : 'verified payment';
  return {
    subject: `[Internal] Lead ${params.leadReference} released to ${params.companyName}`,
    text: `Lead ${params.leadReference} was released to ${params.companyName} (${releaseBasis}).

Homeowner: ${params.homeownerName}
Phone: ${params.phone}
Email: ${params.email}
Postcode: ${params.postcode}${appointmentLine ? `
Appointment: ${appointmentLine}` : ''}`,
    html: `<p>Lead ${reference} was released to ${company} (${escapeHtml(releaseBasis)}).</p>
<p>
Homeowner: ${name}<br>
Phone: ${phone}<br>
Email: ${email}<br>
Postcode: ${postcode}${appointmentLine ? `<br>
Appointment: ${escapeHtml(appointmentLine)}` : ''}
</p>`,
  };
}

// Deliberately does not say the buyer is active -- approval here means approved to proceed
// to commercial discussion, not activation. Activation is a separate, later step.
export function applicationApprovedForCommercialReviewEmail(contactName: string): EmailContent {
  const name = escapeHtml(contactName);
  return {
    subject: 'Your Halo Lead Exchange application has progressed',
    text: `Hi ${contactName},

Good news — your application has been reviewed and approved to proceed to the commercial agreement stage.

We'll be in touch to confirm your service area, lead pricing, availability and purchasing arrangements.

Your buyer account is not yet active. We'll confirm activation once the commercial arrangements have been agreed.

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: 'Your Halo Lead Exchange application has progressed',
      preheader: 'Your application has been reviewed and approved to proceed to the commercial agreement stage.',
      eyebrow: 'Application update',
      headline: 'Your application has progressed',
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph('Good news — your application has been reviewed and approved to proceed to the commercial agreement stage.')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 4px;border-collapse:collapse;">
${detailRows([
  { label: 'Application', valueHtml: 'Reviewed and approved' },
  { label: 'Next step', valueHtml: '<strong>Commercial agreement</strong>' },
  { label: 'Buyer account', valueHtml: 'Not yet active' },
])}
</table>
${paragraph("We'll be in touch to confirm your service area, lead pricing, availability and purchasing arrangements.")}
${paragraph("Your buyer account is not yet active. We'll confirm activation once the commercial arrangements have been agreed.")}
${signOff()}`,
      footerHtml: APPLICANT_FOOTER,
    }),
  };
}

// Five-step buyer prospect nurture sequence (lib/buyerProspectEmail.ts). Each step is a pure
// function of its position, taking only what it needs to personalise the greeting and the
// application link -- no pricing, volume or verification claims anywhere in this sequence,
// consistent with the rest of this file's "wording is Fabien's, never invented" discipline.
// Steps exit this sequence entirely once a prospect converts (see nurture_status = 'CONVERTED'),
// so there is no "stop emailing me, I already applied" message to write -- it's structurally
// impossible to receive step 3+ after converting.

export function prospectWelcomeEmail(params: { contactName: string; applyUrl: string; unsubscribeUrl: string }): EmailContent {
  const name = escapeHtml(params.contactName);
  const footer = prospectFooter(params.unsubscribeUrl);
  return {
    subject: 'Thanks for your interest in the Halo Lead Exchange',
    text: `Hi ${params.contactName},

Thanks for registering your interest in the Halo Lead Exchange.

We connect businesses with relevant homeowner enquiries through a structured marketplace: enquiries are generated through targeted acquisition campaigns, checked against agreed criteria, and only offered to approved buyers.

This is the first of up to 5 emails explaining how the marketplace works, how enquiries are qualified, and what the application and onboarding process involves.

If you'd rather go straight to the full application, you can do that any time here: ${params.applyUrl}

Kind regards,
Halo Strategic${footer.text}`,
    html: leadEmailLayout({
      title: "Thanks for your interest in the Halo Lead Exchange",
      preheader: "Thanks for your interest in the Halo Lead Exchange",
      eyebrow: 'Halo Lead Exchange &middot; 1 of 5',
      headline: "Thanks for your interest in the Halo Lead Exchange",
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph("Thanks for registering your interest in the Halo Lead Exchange.")}
${paragraph("We connect businesses with relevant homeowner enquiries through a structured marketplace: enquiries are generated through targeted acquisition campaigns, checked against agreed criteria, and only offered to approved buyers.")}
${paragraph("This is the first of up to 5 emails explaining how the marketplace works, how enquiries are qualified, and what the application and onboarding process involves.")}
${paragraph("If you'd rather go straight to the full application, you can do that any time here:")}
<div style="margin-top:20px;">${primaryButton(params.applyUrl, 'Apply to become a buyer')}</div>
${signOff()}`,
      footerHtml: footer.html,
    }),
    headers: footer.headers,
  };
}

export function prospectModelExplainerEmail(params: { contactName: string; applyUrl: string; unsubscribeUrl: string }): EmailContent {
  const name = escapeHtml(params.contactName);
  const footer = prospectFooter(params.unsubscribeUrl);
  return {
    subject: 'How the Halo Lead Exchange actually works',
    text: `Hi ${params.contactName},

A quick explanation of the model behind the Lead Exchange.

A lead is an input into a commercial system, not the outcome on its own. That's why enquiries are checked against criteria agreed with each buyer before anything is offered, rather than sold as raw, unqualified volume.

Enquiries are only ever offered to a buyer whose approved coverage area and criteria match, and only once an application has been reviewed and an onboarding call completed.

Ready to apply? ${params.applyUrl}

Kind regards,
Halo Strategic${footer.text}`,
    html: leadEmailLayout({
      title: "How the Halo Lead Exchange actually works",
      preheader: "How the Halo Lead Exchange actually works",
      eyebrow: 'Halo Lead Exchange &middot; 2 of 5',
      headline: "How the Halo Lead Exchange actually works",
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph("A quick explanation of the model behind the Lead Exchange.")}
${paragraph("A lead is an input into a commercial system, not the outcome on its own. That's why enquiries are checked against criteria agreed with each buyer before anything is offered, rather than sold as raw, unqualified volume.")}
${paragraph("Enquiries are only ever offered to a buyer whose approved coverage area and criteria match, and only once an application has been reviewed and an onboarding call completed.")}
${paragraph("Ready to apply?")}
<div style="margin-top:20px;">${primaryButton(params.applyUrl, 'Apply to become a buyer')}</div>
${signOff()}`,
      footerHtml: footer.html,
    }),
    headers: footer.headers,
  };
}

export function prospectQualityApproachEmail(params: { contactName: string; applyUrl: string; unsubscribeUrl: string }): EmailContent {
  const name = escapeHtml(params.contactName);
  const footer = prospectFooter(params.unsubscribeUrl);
  return {
    subject: 'How enquiries are qualified before they reach a buyer',
    text: `Hi ${params.contactName},

Before any enquiry reaches a buyer, it's checked against the criteria agreed with that buyer: things like coverage area, property type and the qualification questions relevant to that industry.

Buyers only ever see enquiries that are a genuine fit for their business. If there isn't a suitable match, the enquiry isn't shared with anyone.

This is also why onboarding matters: the criteria that make an enquiry a "fit" for your business are agreed with you directly, not assumed.

Apply here when you're ready: ${params.applyUrl}

Kind regards,
Halo Strategic${footer.text}`,
    html: leadEmailLayout({
      title: "How enquiries are qualified before they reach a buyer",
      preheader: "How enquiries are qualified before they reach a buyer",
      eyebrow: 'Halo Lead Exchange &middot; 3 of 5',
      headline: "How enquiries are qualified before they reach a buyer",
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph("Before any enquiry reaches a buyer, it's checked against the criteria agreed with that buyer: things like coverage area, property type and the qualification questions relevant to that industry.")}
${paragraph("Buyers only ever see enquiries that are a genuine fit for their business. If there isn't a suitable match, the enquiry isn't shared with anyone.")}
${paragraph("This is also why onboarding matters: the criteria that make an enquiry a &ldquo;fit&rdquo; for your business are agreed with you directly, not assumed.")}
${paragraph("Apply here when you're ready:")}
<div style="margin-top:20px;">${primaryButton(params.applyUrl, 'Apply to become a buyer')}</div>
${signOff()}`,
      footerHtml: footer.html,
    }),
    headers: footer.headers,
  };
}

export function prospectApplicationEmail(params: { contactName: string; applyUrl: string; unsubscribeUrl: string }): EmailContent {
  const name = escapeHtml(params.contactName);
  const footer = prospectFooter(params.unsubscribeUrl);
  return {
    subject: 'Ready to apply to the Halo Lead Exchange?',
    text: `Hi ${params.contactName},

If the Lead Exchange looks like a fit so far, the next step is the full buyer application: your business details, coverage area and service capability.

Applications are reviewed individually -- access isn't automatic, and every approved applicant completes a mandatory onboarding call before any account is activated.

Start the application here: ${params.applyUrl}

Kind regards,
Halo Strategic${footer.text}`,
    html: leadEmailLayout({
      title: "Ready to apply to the Halo Lead Exchange?",
      preheader: "Ready to apply to the Halo Lead Exchange?",
      eyebrow: 'Halo Lead Exchange &middot; 4 of 5',
      headline: "Ready to apply to the Halo Lead Exchange?",
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph("If the Lead Exchange looks like a fit so far, the next step is the full buyer application: your business details, coverage area and service capability.")}
${paragraph("Applications are reviewed individually &mdash; access isn't automatic, and every approved applicant completes a mandatory onboarding call before any account is activated.")}
${paragraph("Start the application here:")}
<div style="margin-top:20px;">${primaryButton(params.applyUrl, 'Start your application')}</div>
${signOff()}`,
      footerHtml: footer.html,
    }),
    headers: footer.headers,
  };
}

export function prospectNextStepsEmail(params: { contactName: string; applyUrl: string; unsubscribeUrl: string }): EmailContent {
  const name = escapeHtml(params.contactName);
  const footer = prospectFooter(params.unsubscribeUrl);
  return {
    subject: 'What happens after you apply',
    text: `Hi ${params.contactName},

A quick summary of what happens once you submit the full application:

1. Halo reviews your application against agreed criteria.
2. If approved, you'll be invited to a mandatory onboarding call to agree coverage, criteria and commercial terms.
3. Once terms are agreed, your account is activated.

This is the last email in this introductory sequence. If you're ready, you can apply here: ${params.applyUrl}

Kind regards,
Halo Strategic${footer.text}`,
    html: leadEmailLayout({
      title: "What happens after you apply",
      preheader: "What happens after you apply",
      eyebrow: 'Halo Lead Exchange &middot; 5 of 5',
      headline: "What happens after you apply",
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph("A quick summary of what happens once you submit the full application:")}
${stepList(["Halo reviews your application against agreed criteria.", "If approved, you'll be invited to a mandatory onboarding call to agree coverage, criteria and commercial terms.", "Once terms are agreed, your account is activated."])}
${paragraph("This is the last email in this introductory sequence. If you're ready, you can apply here:")}
<div style="margin-top:20px;">${primaryButton(params.applyUrl, 'Start your application')}</div>
${signOff()}`,
      footerHtml: footer.html,
    }),
    headers: footer.headers,
  };
}

// ---------------------------------------------------------------------------------------------
// Homeowner emails (prepared 2026-12-01; sending is off until HOMEOWNER_EMAILS_ENABLED is set and
// Fabien approves). Rules agreed with Fabien:
//   * Enquiry received confirms receipt only. It never implies the enquiry is approved, matched or
//     that anyone will definitely be in touch.
//   * Business matched names the business only after the homeowner has explicitly agreed to that
//     introduction (lib/homeownerEmail.ts checks the recorded confirmation before sending), using
//     the name exactly as it was given to them.
//   * Neither email repeats the homeowner's own contact details or full address back to them, and
//     neither discloses anything about the buyer beyond the name they already agreed to.
// The unsubscribe-style footer is deliberately absent: these are service emails about an enquiry
// the homeowner made, not marketing.

const HOMEOWNER_FOOTER = `Halo Lead Exchange is part of Halo Strategic. You are receiving this because you made an enquiry with us. <a href="${PRIVACY_POLICY_URL}" style="color:#44546A;text-decoration:underline;">How we use your information</a>`;

export function homeownerEnquiryReceivedEmail(params: {
  firstName: string;
  leadReference: string;
  serviceLabel: string; // e.g. "Solar & Battery"
  postcode: string;
}): EmailContent {
  const name = escapeHtml(params.firstName);
  const service = escapeHtml(params.serviceLabel);
  const reference = escapeHtml(params.leadReference);
  const area = escapeHtml(outwardPostcode(params.postcode));
  return {
    subject: `We've received your ${params.serviceLabel} enquiry`,
    text: `Hi ${params.firstName},

Thanks for your ${params.serviceLabel} enquiry. This is just to confirm we've received it.

What happens next:
1. We check the details you've given us. We may phone or email you if anything needs confirming.
2. If there's a suitable specialist covering your area, we'll ask you before we pass your details to them, and tell you who they are.
3. Your details are only shared with a business you've agreed to.

Receiving your enquiry doesn't mean it has been matched yet, and we can't guarantee a specialist is available in every area.

Your reference: ${params.leadReference} (${outwardPostcode(params.postcode)})

If you've changed your mind or anything is wrong, just reply to this email.

Kind regards,
Halo Strategic

How we use your information: ${PRIVACY_POLICY_URL}`,
    html: leadEmailLayout({
      title: `We've received your ${service} enquiry`,
      preheader: `Thanks for your ${service} enquiry. Here's what happens next.`,
      eyebrow: 'Enquiry received',
      headline: `We've received your ${service} enquiry`,
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph(`Thanks for your ${service} enquiry. This is just to confirm we've received it.`)}
<div style="margin-top:22px;font-family:'Courier New',Courier,monospace;font-size:12px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:#7A5F33;">What happens next</div>
${stepList([
  "We check the details you've given us. We may phone or email you if anything needs confirming.",
  "If there's a suitable specialist covering your area, we'll ask you before we pass your details to them, and tell you who they are.",
  "Your details are only shared with a business you've agreed to.",
])}
${smallNote("Receiving your enquiry doesn't mean it has been matched yet, and we can't guarantee a specialist is available in every area.")}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 4px;border-collapse:collapse;">
${detailRows([{ label: 'Your reference', valueHtml: reference, mono: true }, { label: 'Area', valueHtml: area }])}
</table>
${paragraph("If you've changed your mind or anything is wrong, just reply to this email.")}
${signOff()}`,
      footerHtml: HOMEOWNER_FOOTER,
    }),
  };
}

// Meta follow-up (Fabien, 2026-12-08): replaces the follow-up text while SMS stays off. Sent once,
// straight after a Meta Instant Form enquiry, with the homeowner's single-use link to finish it.
// Same promise as the approved text: nothing is shared until they agree.
export function homeownerFollowUpEmail(params: {
  firstName: string;
  leadReference: string;
  serviceLabel: string; // e.g. "Solar & Battery"
  followUpUrl: string;
  linkValidDays: number;
}): EmailContent {
  const name = escapeHtml(params.firstName);
  const service = escapeHtml(params.serviceLabel);
  const reference = escapeHtml(params.leadReference);
  return {
    subject: `Please finish your ${params.serviceLabel} enquiry`,
    text: `Hi ${params.firstName},

Thanks for your ${params.serviceLabel} enquiry through our Facebook form. To look for a suitable specialist in your area, we need a few more details and your permission to share them.

It takes about a minute:
${params.followUpUrl}

What happens next:
1. You answer three short questions and choose what you're happy for us to do.
2. We check your enquiry. We may phone or email you if anything needs confirming.
3. If a specialist covers your area, we'll ask you before we pass your details to them.

This link is just for you. It works once and expires after ${params.linkValidDays} days.

Your reference: ${params.leadReference}

If you didn't make this enquiry or have changed your mind, just reply to this email and we'll remove your details.

Kind regards,
Halo Strategic

How we use your information: ${PRIVACY_POLICY_URL}`,
    html: leadEmailLayout({
      title: `Please finish your ${service} enquiry`,
      preheader: `A few more details and we can look for a specialist in your area.`,
      eyebrow: 'One more step',
      headline: `Please finish your ${service} enquiry`,
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph(`Thanks for your ${service} enquiry through our Facebook form. To look for a suitable specialist in your area, we need a few more details and your permission to share them. It takes about a minute.`)}
${primaryButton(escapeHtml(params.followUpUrl), 'Finish my enquiry')}
<div style="margin-top:22px;font-family:'Courier New',Courier,monospace;font-size:12px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:#7A5F33;">What happens next</div>
${stepList([
  "You answer three short questions and choose what you're happy for us to do.",
  "We check your enquiry. We may phone or email you if anything needs confirming.",
  "If a specialist covers your area, we'll ask you before we pass your details to them.",
])}
${smallNote(`This link is just for you. It works once and expires after ${params.linkValidDays} days.`)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 4px;border-collapse:collapse;">
${detailRows([{ label: 'Your reference', valueHtml: reference, mono: true }])}
</table>
${paragraph("If you didn't make this enquiry or have changed your mind, just reply to this email and we'll remove your details.")}
${signOff()}`,
      footerHtml: HOMEOWNER_FOOTER,
    }),
  };
}

export function homeownerMatchedEmail(params: {
  firstName: string;
  leadReference: string;
  serviceLabel: string;
  namedBusiness: string; // exactly as recorded on the homeowner's confirmation
  appointment?: AppointmentDetails | null;
}): EmailContent {
  const name = escapeHtml(params.firstName);
  const service = escapeHtml(params.serviceLabel);
  const business = escapeHtml(params.namedBusiness);
  const reference = escapeHtml(params.leadReference);
  const when = params.appointment ? formatAppointment(params.appointment) : null;
  return {
    subject: `Your ${params.serviceLabel} enquiry: ${params.namedBusiness} will be in touch`,
    text: `Hi ${params.firstName},

As you agreed, we've passed your enquiry to ${params.namedBusiness}.
${when ? `
Your appointment: ${when}${params.appointment?.locationNotes ? ` (${params.appointment.locationNotes})` : ''}
` : ''}
What to expect:
1. ${params.namedBusiness} ${when ? 'will see you at the time above, and may contact you beforehand to confirm.' : 'will contact you about your enquiry, by phone or email.'}
2. Any quote or agreement is between you and them. You're under no obligation to go ahead.
3. If you don't hear from them, or you've changed your mind, reply to this email and we'll sort it out.

Your reference: ${params.leadReference}

Kind regards,
Halo Strategic

How we use your information: ${PRIVACY_POLICY_URL}`,
    html: leadEmailLayout({
      title: `${business} will be in touch`,
      preheader: `As you agreed, we've passed your enquiry to ${business}.`,
      eyebrow: 'Your enquiry',
      headline: `${business} will be in touch`,
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph(`As you agreed, we've passed your ${service} enquiry to <strong>${business}</strong>.`)}
${when ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 4px;border-collapse:collapse;">
${detailRows([
  { label: 'Your appointment', valueHtml: `<strong>${escapeHtml(when)}</strong>` },
  ...(params.appointment?.locationNotes ? [{ label: 'Where', valueHtml: escapeHtml(params.appointment.locationNotes) }] : []),
])}
</table>` : ''}
<div style="margin-top:22px;font-family:'Courier New',Courier,monospace;font-size:12px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:#7A5F33;">What to expect</div>
${stepList([
  when
    ? `${business} will see you at the time above, and may contact you beforehand to confirm.`
    : `${business} will contact you about your enquiry, by phone or email.`,
  "Any quote or agreement is between you and them. You're under no obligation to go ahead.",
  "If you don't hear from them, or you've changed your mind, reply to this email and we'll sort it out.",
])}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 4px;border-collapse:collapse;">
${detailRows([{ label: 'Your reference', valueHtml: reference, mono: true }])}
</table>
${signOff()}`,
      footerHtml: HOMEOWNER_FOOTER,
    }),
  };
}

// Buyer dashboard sign-in link (stage 1, 2026-12-03). Sent only to a buyer user Fabien has added,
// for an ACTIVE buyer. The link is single use and expires after 15 minutes.
export function buyerSignInEmail(params: { firstName: string; signInUrl: string; minutes: number }): EmailContent {
  const name = escapeHtml(params.firstName);
  return {
    subject: 'Your Halo Lead Exchange sign-in link',
    text: `Hi ${params.firstName},

Use this link to sign in to your Halo Lead Exchange account:

${params.signInUrl}

The link works once and expires in ${params.minutes} minutes.

If you didn't ask to sign in, you can ignore this email. Nobody can sign in without the link.

Kind regards,
Halo Strategic`,
    html: leadEmailLayout({
      title: 'Your Halo Lead Exchange sign-in link',
      preheader: `Your sign-in link. It works once and expires in ${params.minutes} minutes.`,
      eyebrow: 'Sign in',
      headline: 'Your sign-in link',
      bodyHtml: `${paragraph(`Hi ${name},`)}
${paragraph('Use the button below to sign in to your Halo Lead Exchange account.')}
${primaryButton(params.signInUrl, 'Sign in')}
${smallNote(`The link works once and expires in ${params.minutes} minutes. If you didn't ask to sign in, you can ignore this email. Nobody can sign in without the link.`)}
${signOff()}`,
    }),
  };
}
