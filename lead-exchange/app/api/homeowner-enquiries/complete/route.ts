import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { HOMEOWNER_CONSENT_CONFIG } from '../../../../lib/industries';
import { isFollowUpIndustry, type FollowUpIndustry } from '../../../../lib/metaFollowUpToken';
import { hashFollowUpToken } from '../../../../lib/metaFollowUpToken';
import { notifyAdminsOfLead } from '../../../../lib/adminLeadAlert';

// Completes a Meta-sourced lead that was saved incomplete (app/api/integrations/
// meta-homeowner-leads/route.ts) because the live Instant Form doesn't ask the qualification
// questions or for consent. This is the ONLY place that turns such a lead's follow-up token into
// real, explicit consent and a finished qualification -- never inferred, never pre-ticked.
//
// Deliberately mirrors app/api/homeowner-enquiries/route.ts's own three-separate-consent pattern
// (Privacy Policy §3: "Your separate, specific consent to sharing. Not bundled with anything
// else") rather than the Meta Instant Form's single combined checkbox: this page is a normal web
// form with none of Instant Form's UI constraints, so there's no reason to settle for the
// compromise that channel needed. Wording below is reused verbatim from that route, not
// reworded, so the two paths never drift into saying different things about the same consents.
//
// Updates the SAME lead row -- never inserts a new one. Leaves the lead at status 'NEW' (the same
// status a fresh website submission already gets), not 'QUALIFIED': normal admin review and the
// lead-specific homeowner confirmation (required before any allocation regardless, see
// app/api/admin/leads/[id]/allocate/route.ts) still have to happen afterwards, exactly as they
// would for any other lead. This route never touches lead_allocations, homeowner_confirmations,
// payments or any delivery/email table, same discipline as the Meta ingestion route.

// Same floor as /api/contact, /api/admin/login and /api/homeowner-enquiries -- not a replacement
// for a real rate-limiter, just enough friction that guessing tokens by brute force costs more
// than it's worth on top of the 256-bit token space itself.
const submissions = new Map<string, { count: number; firstAttemptAt: number }>();
const MAX_SUBMISSIONS = 5;
const WINDOW_MS = 15 * 60 * 1000;

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const entry = submissions.get(key);
  if (!entry || now - entry.firstAttemptAt > WINDOW_MS) {
    submissions.set(key, { count: 1, firstAttemptAt: now });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_SUBMISSIONS;
}

interface CompletePayload {
  token?: string;
  foam_location?: string;
  foam_type?: string;
  reason_for_enquiry?: string;
  timeframe?: string;
  preferred_contact_method?: string;
  previous_inspection?: string;
  appointment_availability?: string;
  // Solar & Battery (same keys as the solar website form).
  interest_type?: string;
  roof_type?: string;
  existing_solar?: string;
  consent_contact?: boolean;
  consent_share_buyer?: boolean;
  privacy_consent?: boolean;
  marketing_consent?: boolean;
  bot_field?: string;
}

// Per industry: what the page must answer, and the optional extras it may add. Spray foam: exactly
// the three fields the Meta route marks missing -- foam_location/foam_type/previous_inspection/
// appointment_availability stay optional, same as at Meta ingestion. Solar & Battery (added
// 2026-12-08): "what are you interested in" takes the place of the reason question, with the solar
// website form's own keys, so a completed Meta solar lead reads like a website solar lead.
const COMPLETION_FIELDS: Record<FollowUpIndustry, { required: (keyof CompletePayload)[]; optional: (keyof CompletePayload)[] }> = {
  spray_foam_removal: {
    required: ['reason_for_enquiry', 'timeframe', 'preferred_contact_method'],
    optional: ['foam_location', 'foam_type', 'previous_inspection', 'appointment_availability'],
  },
  solar_battery: {
    required: ['interest_type', 'timeframe', 'preferred_contact_method'],
    optional: ['roof_type', 'existing_solar', 'appointment_availability'],
  },
};

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for') ?? 'unknown';
  if (isRateLimited(ip)) {
    return NextResponse.json({ error: 'Too many submissions. Please try again later.' }, { status: 429 });
  }

  let body: CompletePayload;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  // Simple honeypot, same convention as /api/homeowner-enquiries.
  if (body.bot_field) {
    return NextResponse.json({ error: 'Submission rejected.' }, { status: 400 });
  }

  if (!body.token || typeof body.token !== 'string') {
    return NextResponse.json({ error: 'Missing or invalid token.' }, { status: 400 });
  }

  // Three separate, required consents -- never bundled into one checkbox (Privacy Policy §3:
  // "Your separate, specific consent to sharing. Not bundled with anything else"). Wording
  // reused verbatim from app/api/homeowner-enquiries/route.ts.
  if (body.consent_contact !== true) {
    return NextResponse.json({ error: 'Consent to be contacted about this enquiry is required.' }, { status: 400 });
  }
  if (body.consent_share_buyer !== true) {
    return NextResponse.json(
      { error: 'Consent to share your details with a suitable buyer is required.' },
      { status: 400 }
    );
  }
  if (body.privacy_consent !== true) {
    return NextResponse.json({ error: 'You must confirm you have read the Privacy Policy.' }, { status: 400 });
  }

  const tokenHash = hashFollowUpToken(body.token);

  const db = getDatabase();
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Find the lead first, locked, so its industry decides which questions are required before the
    // link is spent: a validation error must never use up the homeowner's single-use link. FOR
    // UPDATE makes a second, concurrent request for the same token wait here, then re-check the
    // row after this transaction commits and find follow_up_token_used_at set (0 rows). Either way,
    // only one submission can ever win a given token.
    const found = await client.query(
      `SELECT l.id, i.slug AS industry_slug FROM leads l JOIN industries i ON i.id = l.industry_id
       WHERE l.follow_up_token_hash = $1 AND l.follow_up_token_used_at IS NULL AND l.follow_up_token_expires_at > now()
       FOR UPDATE OF l`,
      [tokenHash]
    );

    if (found.rows.length === 0) {
      await client.query('ROLLBACK');
      // Deliberately one uniform response for "no such token", "already used" and "expired" --
      // nothing here helps an enumeration attempt distinguish those cases, and a genuine
      // homeowner only ever needs to know the link no longer works.
      return NextResponse.json(
        { error: 'This link is no longer valid. It may have expired or already been used.' },
        { status: 410 }
      );
    }

    const industrySlug = found.rows[0].industry_slug as string;
    if (!isFollowUpIndustry(industrySlug)) {
      await client.query('ROLLBACK');
      console.error(`Lead ${found.rows[0].id} is ${industrySlug}, which has no completion page.`);
      return NextResponse.json({ error: 'This enquiry cannot be completed online. Please contact us.' }, { status: 409 });
    }
    const fields = COMPLETION_FIELDS[industrySlug];
    for (const field of fields.required) {
      if (!body[field]) {
        await client.query('ROLLBACK');
        return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
      }
    }
    const consentConfig = HOMEOWNER_CONSENT_CONFIG[industrySlug];

    const claimed = await client.query(
      `UPDATE leads SET follow_up_token_used_at = now()
       WHERE id = $1 AND follow_up_token_used_at IS NULL
       RETURNING id, qualification_answers, consent_record_id`,
      [found.rows[0].id]
    );

    if (claimed.rows.length === 0) {
      // Can't happen while the row lock is held; kept so a future change can't fail open.
      await client.query('ROLLBACK');
      return NextResponse.json({ error: 'This link is no longer valid. It may have expired or already been used.' }, { status: 410 });
    }

    const leadId = claimed.rows[0].id as number;
    const existingAnswers = (claimed.rows[0].qualification_answers ?? {}) as Record<string, unknown>;
    const existingConsentRecordId = claimed.rows[0].consent_record_id as number | null;

    // consent_record_id should always be NULL at this point (the Meta route never creates one
    // for an incomplete lead), but this is still checked rather than assumed -- a non-null value
    // here would mean consent was already recorded some other way, and this route must never
    // overwrite or duplicate that rather than silently replacing it.
    if (existingConsentRecordId !== null) {
      await client.query('ROLLBACK');
      console.error(`Lead ${leadId} already has consent_record_id ${existingConsentRecordId}; refusing to complete again.`);
      return NextResponse.json({ error: 'This enquiry already has consent recorded.' }, { status: 409 });
    }

    const consentResult = await client.query(
      `INSERT INTO consent_records (wording_version, source, purpose, named_recipient_or_category, lead_id)
       VALUES ($1, $2, 'Contact about enquiry and share with one or more suitable buyers', $3, $4)
       RETURNING id`,
      [consentConfig.consentVersion, `${industrySlug}_homeowner_followup`, consentConfig.namedRecipientOrCategory, leadId]
    );
    const consentRecordId = consentResult.rows[0].id as number;

    // Only 'awaiting_qualification' is removed from any existing review_reasons -- anything else
    // already flagged (e.g. 'renter', 'outside_service_area') is unrelated to qualification/
    // consent completeness and must survive untouched.
    const existingReviewReasons = Array.isArray(existingAnswers.review_reasons)
      ? (existingAnswers.review_reasons as string[]).filter((r) => r !== 'awaiting_qualification')
      : [];

    // Only this industry's own questions are taken from the body. Spray foam keeps the key the
    // Meta route already used on this row (reason_for_enquiry), not the website form's own
    // 'reason_for_removal' name, so one lead never ends up with two differently-named answers to
    // the same question. Optional answers fall back to anything already on the row.
    const industryAnswers: Record<string, unknown> = {};
    for (const field of fields.required) industryAnswers[field] = body[field];
    for (const field of fields.optional) industryAnswers[field] = body[field] ?? existingAnswers[field] ?? null;

    const mergedAnswers = {
      ...existingAnswers,
      ...industryAnswers,
      consent_contact: true,
      consent_share_buyer: true,
      privacy_consent: true,
      marketing_consent: body.marketing_consent ?? false,
      consent_version: consentConfig.consentVersion,
      needs_manual_review: existingReviewReasons.length > 0,
      review_reasons: existingReviewReasons,
      awaiting_qualification: false,
      missing_qualification_fields: [],
      qualification_completed_via: 'website_followup',
      qualification_completed_at: new Date().toISOString(),
    };

    await client.query(
      `UPDATE leads SET qualification_answers = $1::jsonb, consent_record_id = $2, status = 'NEW' WHERE id = $3`,
      [JSON.stringify(mergedAnswers), consentRecordId, leadId]
    );

    await client.query(
      `INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
       VALUES ('system:homeowner_enquiry_followup', 'LEAD_QUALIFICATION_COMPLETED', 'lead', $1, $2)`,
      [leadId, JSON.stringify({ status: 'NEW', consent_version: consentConfig.consentVersion })]
    );

    await client.query('COMMIT');
    await notifyAdminsOfLead(db, leadId, 'META_COMPLETED'); // internal, never throws

    return NextResponse.json(
      { lead_id: leadId, reference: `HLX-LEAD-${String(leadId).padStart(6, '0')}`, status: 'NEW' },
      { status: 200 }
    );
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Completing a homeowner enquiry failed', err);
    return NextResponse.json({ error: 'Something went wrong saving this enquiry.' }, { status: 500 });
  } finally {
    client.release();
  }
}
