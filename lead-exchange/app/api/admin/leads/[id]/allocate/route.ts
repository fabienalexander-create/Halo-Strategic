import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../../../lib/requireAdmin';
import { sendLeadDeliveryEmail } from '../../../../../../lib/leadDeliveryEmail';
import { leadOfferEmail, internalOfferCopyEmail, leadUnlockedEmail, internalReleaseCopyEmail, type AppointmentDetails } from '../../../../../../lib/emailTemplates';
import { categoryLabel, isConfiguredIndustrySlug } from '../../../../../../lib/industries';
import { sendHomeownerMatched } from '../../../../../../lib/homeownerEmail';
import { sendCreditsRunningLowIfNeeded } from '../../../../../../lib/buyerOnboardingEmail';
import { notifyBuyerOfOutcome } from '../../../../../../lib/buyerProblemReports';
import { dashboardUrlForAllocation } from '../../../../../../lib/buyerDashboardLink';

interface Body {
  buyer_id?: number;
  homeowner_confirmation_id?: number;
  package_id?: number;
  payment_link?: string;
  allocation_type?: 'EXCLUSIVE_WINDOW' | 'SHARED';
  // A free replacement for an APPROVED, unresolved replacement request on a pay-per-lead lead
  // (credits ledger, 2026-11-26): no price, no payment, released immediately, and the request is
  // resolved as REPLACEMENT_SUPPLIED in the same transaction. The database enforces every rule.
  replacement_request_id?: number;
  // Required for a BOOKED_APPOINTMENT lead (booked appointments, 2026-11-26), refused otherwise.
  // Halo records the date and time the homeowner agreed by phone; there is no calendar
  // integration. The lead_appointments row is written in the same transaction as the allocation,
  // and a deferred database trigger refuses the commit if it is missing.
  appointment?: {
    scheduled_at?: string;
    kind?: 'IN_PERSON' | 'PHONE' | 'VIDEO';
    location_notes?: string;
    homeowner_confirmed_at?: string;
  };
}

const APPOINTMENT_KINDS = ['IN_PERSON', 'PHONE', 'VIDEO'] as const;

// Offers a lead to a buyer -- the first and only place a lead_allocations row is ever created.
// This models the whole deal as already agreed over the phone (price, or package, already settled
// with the buyer) and recorded here in one step: there's no separate buyer-facing accept/decline
// UI yet, so status goes straight to PURCHASED rather than OFFERED/ACCEPTED (those statuses stay
// available in the schema for a later self-service flow, not used by this route). The price is
// copied from the buyer's agreed_price_per_lead into agreed_price AT THIS MOMENT -- a snapshot --
// and nothing anywhere in this codebase ever updates agreed_price afterwards, so a later change to
// the buyer's rate can never silently alter an existing allocation.
//
// A homeowner confirmation (recorded separately via /api/admin/homeowner-confirmations) is always
// required -- this route checks it belongs to the same lead and buyer and isn't withdrawn itself,
// as a clearer error than the database trigger's own exception, which still applies as the final
// backstop. It is buyer-specific: selling the same lead to two buyers means recording two separate
// confirmations, one naming each business -- never inferred from the other.
//
// Multi-buyer distribution is the default commercial model (Fabien, 2026-11-18: "exclusivity is
// being removed as the default... each homeowner lead may be allocated to multiple suppliers"),
// not a one-off admin override. allocation_type is therefore not a platform-wide default: it
// follows what was actually agreed with the buyer (buyers.exclusivity_arrangement, required
// before a buyer can go ACTIVE) when the admin doesn't pass one explicitly, and an explicit
// request that contradicts that buyer's own contract is refused outright, here and in the
// database trigger (lead_allocations_guard, netlify/database/migrations/
// 20261118100000_multi_buyer_distribution_model.sql). An EXCLUSIVE_WINDOW request is refused the
// moment any live allocation already exists for the lead (you cannot claim exclusivity over a
// lead someone else already has); a SHARED request is allowed regardless, and the database's own
// unique index (uq_lead_allocations_live_per_lead, scoped to allocation_type = 'EXCLUSIVE_WINDOW')
// is the final backstop behind this check.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireAdmin(req);
  if ('response' in auth) return auth.response;

  const leadId = Number(params.id);
  if (!Number.isInteger(leadId)) {
    return NextResponse.json({ error: 'Invalid lead id.' }, { status: 400 });
  }

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  if (!body.buyer_id) {
    return NextResponse.json({ error: 'buyer_id is required.' }, { status: 400 });
  }
  // Issuing a free replacement lead is a financial operation (it gives a lead away at no charge),
  // so like approving a claim, restoring a credit and recording a refund it is owner-only.
  if (body.replacement_request_id && auth.session.role !== 'owner') {
    return NextResponse.json({ error: 'Only an owner can issue a free replacement lead.' }, { status: 403 });
  }
  if (!body.homeowner_confirmation_id) {
    return NextResponse.json({ error: 'homeowner_confirmation_id is required.' }, { status: 400 });
  }
  if (body.allocation_type !== undefined && body.allocation_type !== 'EXCLUSIVE_WINDOW' && body.allocation_type !== 'SHARED') {
    return NextResponse.json({ error: "allocation_type must be 'EXCLUSIVE_WINDOW' or 'SHARED'." }, { status: 400 });
  }

  try {
    const db = getDatabase();

    const leads = await db.sql`
      SELECT l.id, l.status, l.homeowner_name, l.homeowner_contact, l.property_type, l.postcode,
             l.service_requirement, l.lead_type, i.slug AS industry_slug, i.id AS industry_id
      FROM leads l JOIN industries i ON i.id = l.industry_id
      WHERE l.id = ${leadId}
    `;
    if (leads.length === 0) {
      return NextResponse.json({ error: 'No matching lead found.' }, { status: 404 });
    }
    const lead = leads[0] as {
      id: number; status: string; homeowner_name: string; homeowner_contact: { email?: string; mobile?: string };
      property_type: string; postcode: string; service_requirement: string; industry_slug: string; industry_id: number;
      lead_type: 'VERIFIED_ENQUIRY' | 'BOOKED_APPOINTMENT';
    };
    const isAppointment = lead.lead_type === 'BOOKED_APPOINTMENT';

    // A booked appointment needs the agreed date and time, and goes to one buyer only.
    let appointment: (AppointmentDetails & { homeownerConfirmedAt: string }) | null = null;
    if (isAppointment) {
      const a = body.appointment ?? {};
      const scheduled = a.scheduled_at ? new Date(a.scheduled_at) : null;
      const confirmed = a.homeowner_confirmed_at ? new Date(a.homeowner_confirmed_at) : null;
      if (!scheduled || Number.isNaN(scheduled.getTime()) || scheduled.getTime() <= Date.now()) {
        return NextResponse.json({ error: 'A booked appointment needs a date and time in the future (appointment.scheduled_at).' }, { status: 400 });
      }
      if (!a.kind || !APPOINTMENT_KINDS.includes(a.kind)) {
        return NextResponse.json({ error: "appointment.kind must be 'IN_PERSON', 'PHONE' or 'VIDEO'." }, { status: 400 });
      }
      if (!confirmed || Number.isNaN(confirmed.getTime()) || confirmed.getTime() > Date.now()) {
        return NextResponse.json({ error: 'Record when the homeowner agreed the appointment (appointment.homeowner_confirmed_at, not in the future).' }, { status: 400 });
      }
      if (body.allocation_type === 'SHARED') {
        return NextResponse.json({ error: 'A booked appointment goes to one buyer only; it cannot be SHARED.' }, { status: 409 });
      }
      appointment = {
        scheduledAt: scheduled.toISOString(), kind: a.kind,
        locationNotes: a.location_notes?.trim() || null, homeownerConfirmedAt: confirmed.toISOString(),
      };
    } else if (body.appointment) {
      return NextResponse.json({ error: 'This lead is a verified enquiry, not a booked appointment.' }, { status: 400 });
    }

    // Allocation only ever happens in a live category (lib/industries.ts CATEGORIES). Prepared and
    // future categories cannot take enquiries anyway; this is the backstop at the point of sale.
    if (!isConfiguredIndustrySlug(lead.industry_slug)) {
      return NextResponse.json(
        { error: `${categoryLabel(lead.industry_slug)} is not a live category yet; its leads cannot be allocated.` },
        { status: 409 }
      );
    }

    // QUALIFICATION_PENDING is the status every Meta-sourced lead is created at -- including an
    // incomplete one still missing its qualification answers and/or consent (Fabien, 2026-11-18:
    // "an incomplete lead cannot be allocated"). Blocking on this specific status, rather than
    // requiring status === 'QUALIFIED', is deliberate: NEW is the status every website-sourced
    // lead already sits at today, with nothing in this codebase that ever promotes NEW to
    // QUALIFIED, so a blanket QUALIFIED-only gate would also block every existing, already-live
    // website lead from ever being allocated -- a real regression, not a safeguard. Once a
    // Meta-sourced lead's qualification is completed (app/api/homeowner-enquiries/complete/
    // route.ts), it moves to NEW, same as a website lead, and becomes allocatable the same way.
    if (lead.status === 'QUALIFICATION_PENDING') {
      return NextResponse.json(
        { error: 'This lead is still awaiting qualification and consent; it cannot be allocated yet.' },
        { status: 409 }
      );
    }

    const liveAllocations = await db.sql`
      SELECT id, buyer_id FROM lead_allocations WHERE lead_id = ${leadId} AND status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
    `;
    if (liveAllocations.some((a) => (a as { buyer_id: number }).buyer_id === body.buyer_id)) {
      return NextResponse.json({ error: 'This buyer already has a live allocation for this lead.' }, { status: 409 });
    }

    const buyers = await db.sql`
      SELECT id, industry_id, application_status, company_name, contact_email, agreed_price_per_lead,
             agreed_price_per_appointment, exclusivity_arrangement
      FROM buyers WHERE id = ${body.buyer_id}
    `;
    if (buyers.length === 0) {
      return NextResponse.json({ error: 'No matching buyer found.' }, { status: 404 });
    }
    const buyer = buyers[0] as {
      id: number; industry_id: number; application_status: string; company_name: string;
      contact_email: string; agreed_price_per_lead: number | string | null;
      agreed_price_per_appointment: number | string | null; exclusivity_arrangement: 'exclusive' | 'shared' | null;
    };
    if (buyer.application_status !== 'ACTIVE') {
      return NextResponse.json({ error: `Buyer is not ACTIVE (currently ${buyer.application_status}).` }, { status: 409 });
    }
    if (buyer.industry_id !== lead.industry_id) {
      return NextResponse.json({ error: 'This buyer and lead are in different industries.' }, { status: 400 });
    }

    // Default to what was actually agreed with this buyer (buyers.exclusivity_arrangement, set
    // before the buyer could go ACTIVE) rather than to a platform-wide default -- multi-buyer
    // sharing is the normal model now, not a one-off admin override, so there is no single
    // sensible default that ignores the buyer's own contract. A buyer with no arrangement
    // recorded yet defaults to SHARED, the new baseline. An admin can still request a specific
    // type explicitly, but not one that contradicts the buyer's recorded contract.
    // A booked appointment is always EXCLUSIVE_WINDOW (Fabien, 2026-11-26: one buyer only, never
    // shared), whatever the buyer's arrangement for enquiries: one homeowner cannot keep the same
    // appointment with two businesses.
    const allocationType = isAppointment
      ? 'EXCLUSIVE_WINDOW'
      : body.allocation_type ?? (buyer.exclusivity_arrangement === 'exclusive' ? 'EXCLUSIVE_WINDOW' : 'SHARED');
    if (!isAppointment && buyer.exclusivity_arrangement === 'shared' && allocationType === 'EXCLUSIVE_WINDOW') {
      return NextResponse.json({ error: 'This buyer is contracted for shared leads only; cannot allocate EXCLUSIVE_WINDOW.' }, { status: 409 });
    }
    if (buyer.exclusivity_arrangement === 'exclusive' && allocationType === 'SHARED') {
      return NextResponse.json({ error: 'This buyer is contracted for exclusive leads only; cannot allocate SHARED.' }, { status: 409 });
    }
    if (allocationType === 'EXCLUSIVE_WINDOW' && liveAllocations.length > 0) {
      return NextResponse.json({ error: 'This lead already has a live allocation -- cannot claim it exclusively.' }, { status: 409 });
    }

    const confirmations = await db.sql`
      SELECT id, lead_id, buyer_id, withdrawn_at FROM homeowner_confirmations WHERE id = ${body.homeowner_confirmation_id}
    `;
    if (confirmations.length === 0) {
      return NextResponse.json({ error: 'No matching homeowner confirmation found.' }, { status: 404 });
    }
    const confirmation = confirmations[0] as { id: number; lead_id: number; buyer_id: number; withdrawn_at: string | null };
    if (confirmation.lead_id !== leadId || confirmation.buyer_id !== body.buyer_id) {
      return NextResponse.json({ error: 'This homeowner confirmation is for a different lead or buyer.' }, { status: 400 });
    }
    if (confirmation.withdrawn_at) {
      return NextResponse.json({ error: 'This homeowner confirmation has been withdrawn.' }, { status: 409 });
    }

    let agreedPrice: number | null = null;
    let replacementForReference: string | null = null;
    if (body.replacement_request_id) {
      if (body.package_id) {
        return NextResponse.json({ error: 'A free replacement cannot also use a package.' }, { status: 400 });
      }
      const requests = await db.sql`
        SELECT r.id, r.status, r.resolution, la.buyer_id, la.lead_id, la.package_id
        FROM replacement_requests r
        JOIN deliveries d ON d.id = r.delivery_id
        JOIN lead_allocations la ON la.id = d.lead_allocation_id
        WHERE r.id = ${body.replacement_request_id}
      `;
      if (requests.length === 0) {
        return NextResponse.json({ error: 'No matching replacement request found.' }, { status: 404 });
      }
      const rr = requests[0] as { status: string; resolution: string | null; buyer_id: number; lead_id: number; package_id: number | null };
      if (rr.status !== 'APPROVED' || rr.resolution) {
        return NextResponse.json({ error: 'That replacement request is not approved and awaiting a replacement.' }, { status: 409 });
      }
      if (rr.buyer_id !== body.buyer_id) {
        return NextResponse.json({ error: 'That replacement request belongs to a different buyer.' }, { status: 400 });
      }
      if (rr.package_id) {
        return NextResponse.json({ error: 'That lead came from a package: restore the credit instead of supplying a free lead.' }, { status: 409 });
      }
      if (rr.lead_id === leadId) {
        return NextResponse.json({ error: 'A replacement must be a different lead from the one it replaces.' }, { status: 400 });
      }
      agreedPrice = 0;
      replacementForReference = `HLX-LEAD-${String(rr.lead_id).padStart(6, '0')}`;
    } else if (body.package_id) {
      const packages = await db.sql`
        SELECT id, buyer_id, leads_used, leads_included, credits_refunded, expires_at, lead_type FROM buyer_packages WHERE id = ${body.package_id}
      `;
      if (packages.length === 0) {
        return NextResponse.json({ error: 'No matching buyer package found.' }, { status: 404 });
      }
      const pkg = packages[0] as {
        id: number; buyer_id: number; leads_used: number; leads_included: number; credits_refunded: number; expires_at: string | null;
        lead_type: string;
      };
      if (pkg.lead_type !== lead.lead_type) {
        return NextResponse.json({
          error: isAppointment ? 'This package is for verified enquiries, not booked appointments.' : 'This package is for booked appointments, not verified enquiries.',
        }, { status: 409 });
      }
      if (pkg.buyer_id !== body.buyer_id) {
        return NextResponse.json({ error: 'This package belongs to a different buyer.' }, { status: 400 });
      }
      if (pkg.leads_used + pkg.credits_refunded >= pkg.leads_included) {
        return NextResponse.json({ error: 'This package has no remaining leads.' }, { status: 409 });
      }
      if (pkg.expires_at && new Date(pkg.expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: 'This package has expired; its unused credits are due a refund.' }, { status: 409 });
      }
    } else if (isAppointment) {
      if (buyer.agreed_price_per_appointment === null) {
        return NextResponse.json({ error: 'Buyer has no agreed price per booked appointment set; cannot snapshot a price without a package.' }, { status: 422 });
      }
      agreedPrice = Number(buyer.agreed_price_per_appointment);
    } else {
      if (buyer.agreed_price_per_lead === null) {
        return NextResponse.json({ error: 'Buyer has no agreed_price_per_lead set; cannot snapshot a price without a package.' }, { status: 422 });
      }
      // NUMERIC arrives from the driver as a string ("65.00"); normalise once here.
      agreedPrice = Number(buyer.agreed_price_per_lead);
    }

    const allocationSequence = allocationType === 'EXCLUSIVE_WINDOW' ? 1 : null;
    const industryLabel = categoryLabel(lead.industry_slug);
    const leadReference = `HLX-LEAD-${String(leadId).padStart(6, '0')}`;
    const packageCovered = Boolean(body.package_id);
    const isReplacement = Boolean(body.replacement_request_id);
    // Released without a payment: package-covered, or a free replacement.
    const coveredWithoutPayment = packageCovered || isReplacement;

    // One allocation is one business transaction (Fabien, 2026-11-19): the allocation row, the
    // lead's status, its audit entry and its payment row are committed together or not at all, so
    // a failure part-way can never leave a sale recorded without its payment (or a payment with no
    // sale). The lead row is locked first, so two admins allocating the same lead at the same
    // moment are serialised, and the duplicate/overlap checks above are re-run under that lock
    // against what is actually committed -- the earlier reads only give fast, friendly errors.
    // Buyer exclusivity rules are unchanged; the database triggers still enforce them as before.
    const client = await db.pool.connect();
    let allocationId: number;
    let paymentReference: string | null = null;
    let liveBuyerIdsAtCommit: number[] = [];
    try {
      await client.query('BEGIN');

      const locked = await client.query(`SELECT status FROM leads WHERE id = $1 FOR UPDATE`, [leadId]);
      if (locked.rows.length === 0 || locked.rows[0].status === 'QUALIFICATION_PENDING') {
        await client.query('ROLLBACK');
        return NextResponse.json({ error: 'This lead is no longer available to allocate.' }, { status: 409 });
      }

      const liveNow = await client.query(
        `SELECT buyer_id FROM lead_allocations WHERE lead_id = $1 AND status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')`,
        [leadId]
      );
      liveBuyerIdsAtCommit = liveNow.rows.map((r: { buyer_id: number }) => r.buyer_id);
      if (liveBuyerIdsAtCommit.includes(body.buyer_id)) {
        await client.query('ROLLBACK');
        return NextResponse.json({ error: 'This buyer already has a live allocation for this lead.' }, { status: 409 });
      }
      if (allocationType === 'EXCLUSIVE_WINDOW' && liveBuyerIdsAtCommit.length > 0) {
        await client.query('ROLLBACK');
        return NextResponse.json({ error: 'This lead already has a live allocation -- cannot claim it exclusively.' }, { status: 409 });
      }
      // The reverse case (2026-12-03): a shared allocation while another buyer holds the lead
      // exclusively. Checked here under the same lead lock for a clear message; the database
      // refuses it too (trg_lead_allocations_a_exclusive_lock).
      if (allocationType === 'SHARED') {
        const heldExclusively = await client.query(
          `SELECT 1 FROM lead_allocations
            WHERE lead_id = $1 AND allocation_type = 'EXCLUSIVE_WINDOW' AND status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')
              AND NOT (status = 'OFFERED' AND reservation_expires_at IS NOT NULL AND reservation_expires_at <= now())`,
          [leadId]
        );
        if (heldExclusively.rows.length > 0) {
          await client.query('ROLLBACK');
          return NextResponse.json({ error: 'Another buyer holds this lead exclusively, so it cannot also be allocated as shared.' }, { status: 409 });
        }
      }

      const inserted = await client.query(
        `INSERT INTO lead_allocations (
          lead_id, buyer_id, allocation_type, allocation_sequence, status,
          notified_at, decided_at, agreed_price, package_id, homeowner_confirmation_id, replacement_request_id
        ) VALUES ($1, $2, $3, $4, 'PURCHASED', now(), now(), $5, $6, $7, $8)
        RETURNING id`,
        [leadId, body.buyer_id, allocationType, allocationSequence, agreedPrice, body.package_id ?? null, body.homeowner_confirmation_id,
          body.replacement_request_id ?? null]
      );
      allocationId = inserted.rows[0].id as number;

      if (appointment) {
        await client.query(
          `INSERT INTO lead_appointments (lead_allocation_id, scheduled_at, appointment_kind, location_notes,
                                          homeowner_confirmed_at, arranged_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $6)`,
          [allocationId, appointment.scheduledAt, appointment.kind, appointment.locationNotes, appointment.homeownerConfirmedAt,
            auth.session.email]
        );
      }

      if (isReplacement) {
        await client.query(
          `UPDATE replacement_requests SET resolution = 'REPLACEMENT_SUPPLIED', replacement_allocation_id = $2,
                  resolved_by = $3, resolved_at = now()
            WHERE id = $1`,
          [body.replacement_request_id, allocationId, auth.session.email]
        );
        await client.query(
          `INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
           VALUES ($1, 'REPLACEMENT_SUPPLIED', 'replacement_request', $2, $3)`,
          [auth.session.email, body.replacement_request_id, JSON.stringify({ replacement_allocation_id: allocationId, lead_id: leadId })]
        );
      }

      await client.query(`UPDATE leads SET status = 'RESERVED' WHERE id = $1`, [leadId]);

      await client.query(
        `INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
         VALUES ($1, 'LEAD_ALLOCATED', 'lead_allocation', $2, $3)`,
        [auth.session.email, allocationId, JSON.stringify({
          lead_id: leadId, buyer_id: body.buyer_id, agreed_price: agreedPrice, package_id: body.package_id ?? null,
          replacement_request_id: body.replacement_request_id ?? null, lead_type: lead.lead_type,
          appointment_scheduled_at: appointment?.scheduledAt ?? null,
          allocation_type: allocationType, other_live_buyer_ids: liveBuyerIdsAtCommit,
        })]
      );

      if (!coveredWithoutPayment) {
        const paymentInserted = await client.query(
          `INSERT INTO payments (lead_allocation_id, expected_amount, status, payment_link)
           VALUES ($1, $2, 'PENDING', $3) RETURNING id`,
          [allocationId, agreedPrice, body.payment_link ?? null]
        );
        const paymentId = paymentInserted.rows[0].id as number;
        paymentReference = `HLX-PAY-${String(paymentId).padStart(6, '0')}`;
        await client.query(`UPDATE payments SET payment_reference = $1 WHERE id = $2`, [paymentReference, paymentId]);
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      // The database's own allocation guard (lead_allocations_guard trigger, unique index) is the
      // final backstop behind the checks above; its refusals are a business answer, not a crash.
      const message = err instanceof Error ? err.message : '';
      const code = (err as { code?: string }).code;
      if (/no future appointment|appointment time must be|homeowner confirmation time/i.test(message)) {
        return NextResponse.json({ error: 'The appointment details were refused: check the time is in the future and try again.' }, { status: 409 });
      }
      if (code === '23505' || /live allocation|exclusive|one buyer|withdrawn|different lead or buyer|package|replacement|expired|lead type/i.test(message)) {
        return NextResponse.json({ error: 'This allocation conflicts with an existing one and was not recorded.' }, { status: 409 });
      }
      throw err;
    } finally {
      client.release();
    }

    // Offer emails are sent after the allocation (and, if applicable, the payment row) are
    // already committed, and never allowed to throw -- a failed email must never undo an
    // already-recorded allocation. Admin addresses looked up the same way as ADMIN_NEW_APPLICATION.
    const adminRows = await db.sql`SELECT email FROM admin_users ORDER BY id`;
    const adminEmails = (adminRows as { email: string }[]).map((r) => r.email).join(',');

    await sendLeadDeliveryEmail(db, {
      leadAllocationId: allocationId,
      emailType: 'LEAD_OFFER',
      to: buyer.contact_email,
      ...leadOfferEmail({
        leadReference, industryLabel, postcode: lead.postcode, propertyType: lead.property_type,
        serviceRequirement: lead.service_requirement, currency: 'GBP', price: agreedPrice,
        packageCovered, paymentReference, paymentLink: body.payment_link ?? null, replacementForReference, appointment,
        dashboardUrl: await dashboardUrlForAllocation(db, allocationId),
      }),
    });
    if (adminEmails) {
      await sendLeadDeliveryEmail(db, {
        leadAllocationId: allocationId,
        emailType: 'INTERNAL_OFFER_COPY',
        to: adminEmails,
        ...internalOfferCopyEmail({
          leadReference, companyName: buyer.company_name, industryLabel, postcode: lead.postcode,
          price: agreedPrice, packageCovered, replacementForReference, appointment,
        }),
      });
    }

    let released = false;
    if (coveredWithoutPayment) {
      // Package-covered allocations need no payment: release (a delivery record, then the unlock
      // emails) can happen immediately. allocation_release_check still runs as the database's own
      // gate on the deliveries INSERT below -- this isn't trusted blindly.
      try {
        await db.sql`
          INSERT INTO deliveries (lead_allocation_id, delivery_method, delivered_to_email, delivered_at, status)
          VALUES (${allocationId}, 'email', ${buyer.contact_email}, now(), 'SENT')
        `;
        await db.sql`UPDATE leads SET status = 'DELIVERED' WHERE id = ${leadId}`;
        released = true;
      } catch (err) {
        console.error(`Release check blocked delivery for allocation ${allocationId} despite package cover`, err);
      }

      if (released) {
        await sendLeadDeliveryEmail(db, {
          leadAllocationId: allocationId,
          emailType: 'LEAD_UNLOCKED',
          to: buyer.contact_email,
          ...leadUnlockedEmail({
            leadReference, industryLabel, homeownerName: lead.homeowner_name,
            phone: lead.homeowner_contact?.mobile ?? '', email: lead.homeowner_contact?.email ?? '',
            postcode: lead.postcode, propertyType: lead.property_type, serviceRequirement: lead.service_requirement,
            appointment, dashboardUrl: await dashboardUrlForAllocation(db, allocationId),
          }),
        });
        if (adminEmails) {
          await sendLeadDeliveryEmail(db, {
            leadAllocationId: allocationId,
            emailType: 'INTERNAL_RELEASE_COPY',
            to: adminEmails,
            ...internalReleaseCopyEmail({
              leadReference, companyName: buyer.company_name, homeownerName: lead.homeowner_name,
              phone: lead.homeowner_contact?.mobile ?? '', email: lead.homeowner_contact?.email ?? '',
              postcode: lead.postcode, packageCovered: true, replacementForReference, appointment,
            }),
          });
        }
        // Homeowner "matched" email: only after release, and only with the homeowner's recorded,
        // un-withdrawn confirmation for this business. Off unless HOMEOWNER_EMAILS_ENABLED=true.
        await sendHomeownerMatched(db, allocationId);
      }
    }
    // A credit was just used: tell the buyer once when they are down to their last one.
    // Off unless BUYER_ONBOARDING_EMAILS_ENABLED=true; never throws.
    if (packageCovered) await sendCreditsRunningLowIfNeeded(db, body.buyer_id, lead.lead_type);
    // A replacement lead resolves a claim: tell the buyer if they filed it from the dashboard.
    if (body.replacement_request_id) await notifyBuyerOfOutcome(db, body.replacement_request_id);

    return NextResponse.json({
      allocation_id: allocationId, status: 'PURCHASED', package_covered: packageCovered, lead_type: lead.lead_type,
      appointment_scheduled_at: appointment?.scheduledAt ?? null,
      replacement_request_id: body.replacement_request_id ?? null, payment_reference: paymentReference, released,
    });
  } catch (err) {
    console.error('Allocating lead failed', err);
    return NextResponse.json({ error: 'Failed to allocate lead.' }, { status: 500 });
  }
}
