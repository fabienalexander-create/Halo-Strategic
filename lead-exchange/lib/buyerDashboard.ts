import { NextRequest, NextResponse } from 'next/server';
import { getDatabase } from '@netlify/database';
import { buyerJson } from './buyerSession';
import { requireBuyer, BuyerContext } from './requireBuyer';
import { categoryLabel } from './industries';

// Buyer dashboard, stage 2 (2026-12-03): read-only. Credit balance, unlocked leads, transaction
// history. Nothing here writes, spends or changes anything.
//
// Tenant isolation: every query takes the buyer id from requireBuyer (the signed-in session,
// re-checked against the database), never from the request, and filters by it.
// Redaction: homeowner contact details are only SELECTED for allocations to this buyer that have a
// SENT delivery (i.e. were released to them), and are blanked in SQL if the homeowner has since
// withdrawn agreement. They are never fetched and hidden later.

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

export const leadReference = (leadId: number) => `HLX-LEAD-${String(leadId).padStart(6, '0')}`;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export async function getBalances(db: Db, buyerId: number) {
  const rows = await db.sql`
    SELECT pb.buyer_package_id, pb.lead_type, pb.leads_included, pb.credits_remaining, pb.credits_restored,
           pb.credits_refunded, pb.amount_paid, pb.currency, pb.verified_at, pb.expires_at, pb.balance_status,
           pb.refund_due_amount, bp.recorded_as_pre_ledger
      FROM package_balances pb JOIN buyer_packages bp ON bp.id = pb.buyer_package_id
     WHERE pb.buyer_id = ${buyerId}
     ORDER BY pb.verified_at DESC, pb.buyer_package_id DESC
  `;
  const packages = rows.map((r) => ({
    id: r.buyer_package_id as number,
    lead_type: r.lead_type as string,
    leads_included: r.leads_included as number,
    credits_remaining: r.credits_remaining as number,
    credits_restored: r.credits_restored as number,
    credits_refunded: r.credits_refunded as number,
    amount_paid: num(r.amount_paid),
    currency: r.currency as string,
    verified_at: r.verified_at,
    expires_at: r.expires_at,
    status: r.balance_status as string,
    refund_due_amount: num(r.refund_due_amount),
    recorded_before_dashboard: r.recorded_as_pre_ledger as boolean,
  }));
  // Only credits that can actually be spent: ACTIVE packages (not expired, not used up).
  const usable = (type: string) => packages.filter((p) => p.status === 'ACTIVE' && p.lead_type === type).reduce((s, p) => s + p.credits_remaining, 0);
  return {
    totals: { verified_enquiry_credits: usable('VERIFIED_ENQUIRY'), booked_appointment_credits: usable('BOOKED_APPOINTMENT') },
    packages,
  };
}

export async function getUnlockedLeads(db: Db, buyerId: number) {
  const rows = await db.sql`
    SELECT la.id AS allocation_id, la.lead_id, la.package_id IS NOT NULL AS paid_with_credit, la.agreed_price,
           la.replacement_request_id IS NOT NULL AS free_replacement,
           l.lead_type, l.property_type, l.service_requirement, i.slug AS industry_slug,
           d.delivered_at,
           hc.withdrawn_at AS agreement_withdrawn_at,
           CASE WHEN hc.withdrawn_at IS NULL THEN l.homeowner_name END AS homeowner_name,
           CASE WHEN hc.withdrawn_at IS NULL THEN l.homeowner_contact->>'mobile' END AS phone,
           CASE WHEN hc.withdrawn_at IS NULL THEN l.homeowner_contact->>'email' END AS email,
           CASE WHEN hc.withdrawn_at IS NULL THEN l.postcode END AS postcode,
           ap.scheduled_at AS appointment_at, ap.appointment_kind, ap.status AS appointment_status,
           rr.status AS report_status, rr.resolution AS report_resolution, rr.created_at AS reported_at
      FROM lead_allocations la
      JOIN LATERAL (
        SELECT id, delivered_at FROM deliveries
         WHERE lead_allocation_id = la.id AND status = 'SENT'
         ORDER BY delivered_at, id LIMIT 1
      ) d ON true
      JOIN leads l ON l.id = la.lead_id
      JOIN industries i ON i.id = l.industry_id
      LEFT JOIN homeowner_confirmations hc ON hc.id = la.homeowner_confirmation_id
      LEFT JOIN LATERAL (
        SELECT scheduled_at, appointment_kind, status FROM lead_appointments
         WHERE lead_allocation_id = la.id ORDER BY id DESC LIMIT 1
      ) ap ON true
      LEFT JOIN LATERAL (
        SELECT r.status, r.resolution, r.created_at FROM replacement_requests r
         JOIN deliveries rd ON rd.id = r.delivery_id
         WHERE rd.lead_allocation_id = la.id ORDER BY r.id DESC LIMIT 1
      ) rr ON true
     WHERE la.buyer_id = ${buyerId}
     ORDER BY d.delivered_at DESC, la.id DESC
  `;
  return rows.map((r) => ({
    reference: leadReference(r.lead_id as number),
    service: categoryLabel(r.industry_slug as string),
    lead_type: r.lead_type as string,
    property_type: r.property_type as string,
    work_required: r.service_requirement as string,
    unlocked_at: r.delivered_at,
    paid_with: r.paid_with_credit ? 'credit' : r.free_replacement ? 'free replacement' : 'payment',
    price: r.paid_with_credit || r.free_replacement ? null : num(r.agreed_price),
    agreement_withdrawn_at: r.agreement_withdrawn_at ?? null,
    homeowner: r.agreement_withdrawn_at ? null : {
      name: r.homeowner_name as string, phone: (r.phone as string) ?? '', email: (r.email as string) ?? '', postcode: r.postcode as string,
    },
    appointment: r.appointment_at ? { at: r.appointment_at, kind: r.appointment_kind as string, status: r.appointment_status as string } : null,
    report_closes_at: new Date(new Date(r.delivered_at as string).getTime() + 5 * 24 * 3600 * 1000).toISOString(),
    problem_report: r.report_status ? { status: r.report_status as string, resolution: (r.report_resolution as string) ?? null, reported_at: r.reported_at } : null,
  }));
}

export async function getTransactions(db: Db, buyerId: number) {
  const rows = await db.sql`
    SELECT t.occurred_at, t.kind, t.buyer_package_id, t.credits, t.amount, t.currency, t.reference, la.lead_id
      FROM buyer_transactions t
      LEFT JOIN lead_allocations la ON la.id = t.lead_allocation_id AND la.buyer_id = t.buyer_id
     WHERE t.buyer_id = ${buyerId}
     ORDER BY t.occurred_at DESC, t.kind
     LIMIT 500
  `;
  return rows.map((r) => ({
    at: r.occurred_at,
    kind: r.kind as string,
    package_id: (r.buyer_package_id as number) ?? null,
    lead_reference: r.lead_id ? leadReference(r.lead_id as number) : null,
    credits: (r.credits as number) ?? null,
    amount: num(r.amount),
    currency: r.currency as string,
    reference: (r.reference as string) ?? null,
  }));
}

/**
 * The one way buyer data routes are written: sign-in and database re-check, the handler with the
 * session's buyer only, no-store on every response, failures that reveal nothing.
 */
export function buyerReadRoute(name: string, handler: (db: Db, ctx: BuyerContext) => Promise<unknown>) {
  return async function GET(req: NextRequest): Promise<NextResponse> {
    const auth = await requireBuyer(req);
    if ('response' in auth) return auth.response;
    try {
      return buyerJson(await handler(getDatabase(), auth.ctx));
    } catch (err) {
      console.error(`Buyer ${name} read failed for buyer ${auth.ctx.buyer.id}`, err);
      return buyerJson({ error: 'Could not load this right now. Please try again shortly.' }, { status: 500 });
    }
  };
}
