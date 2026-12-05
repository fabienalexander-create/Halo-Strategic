import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { buyerJson, isSameOriginRequest } from './buyerSession';
import { requireBuyer } from './requireBuyer';
import { declineOffer, OfferError, Pool, unlockOffer } from './buyerOffers';
import { sendLeadDeliveryEmail } from './leadDeliveryEmail';
import { internalReleaseCopyEmail, leadUnlockedEmail } from './emailTemplates';
import { categoryLabel } from './industries';
import { leadReference } from './buyerDashboard';
import { sendHomeownerMatched } from './homeownerEmail';
import { sendCreditsRunningLowIfNeeded } from './buyerOnboardingEmail';
import { dashboardUrlForAllocation } from './buyerDashboardLink';

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>>; pool: Pool };

// After a committed unlock: the same emails the admin release sends today (buyer details email,
// internal copy, homeowner "matched" email if switched on). They never throw: the unlock is
// already recorded and the details are already on the dashboard.
async function afterUnlock(db: Db, allocationId: number, leadId: number, companyName: string, contactEmail: string) {
  try {
    const l = (await db.sql`
      SELECT l.homeowner_name, l.homeowner_contact, l.postcode, l.property_type, l.service_requirement, i.slug
        FROM leads l JOIN industries i ON i.id = l.industry_id WHERE l.id = ${leadId}`)[0] as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const ref = leadReference(leadId);
    await sendLeadDeliveryEmail(db, {
      leadAllocationId: allocationId, emailType: 'LEAD_UNLOCKED', to: contactEmail,
      ...leadUnlockedEmail({
        leadReference: ref, industryLabel: categoryLabel(l.slug), homeownerName: l.homeowner_name,
        phone: l.homeowner_contact?.mobile ?? '', email: l.homeowner_contact?.email ?? '',
        postcode: l.postcode, propertyType: l.property_type, serviceRequirement: l.service_requirement,
        dashboardUrl: await dashboardUrlForAllocation(db, allocationId),
      }),
    });
    const admins = (await db.sql`SELECT email FROM admin_users ORDER BY id`).map((r) => r.email as string).join(',');
    if (admins) {
      await sendLeadDeliveryEmail(db, {
        leadAllocationId: allocationId, emailType: 'INTERNAL_RELEASE_COPY', to: admins,
        ...internalReleaseCopyEmail({
          leadReference: `${ref} (unlocked from the dashboard)`, companyName, homeownerName: l.homeowner_name,
          phone: l.homeowner_contact?.mobile ?? '', email: l.homeowner_contact?.email ?? '', postcode: l.postcode, packageCovered: true,
        }),
      });
    }
    await sendHomeownerMatched(db, allocationId);
  } catch (err) {
    console.error(`Post-unlock emails failed for allocation ${allocationId}`, err);
  }
}

export function offerActionRoute(action: 'unlock' | 'decline') {
  return async function POST(req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
    if (!isSameOriginRequest(req)) return buyerJson({ error: 'Request refused.' }, { status: 403 });
    const auth = await requireBuyer(req);
    if ('response' in auth) return auth.response;
    const { buyer, user } = auth.ctx;
    const id = Number(params.id);
    const db = getDatabase() as unknown as Db;
    try {
      if (action === 'decline') return buyerJson(await declineOffer(db.pool, buyer.id, user, id));
      const contact = (await db.sql`SELECT contact_email FROM buyers WHERE id = ${buyer.id}`)[0]?.contact_email as string;
      const result = await unlockOffer(db.pool, { id: buyer.id, contactEmail: contact }, user, id);
      await afterUnlock(db, result.allocationId, result.leadId, buyer.company_name, contact);
      await sendCreditsRunningLowIfNeeded(db, buyer.id); // never throws; off unless enabled
      return buyerJson({ unlocked: true, reference: leadReference(result.leadId) });
    } catch (err) {
      if (err instanceof OfferError) return buyerJson({ error: err.message }, { status: err.status });
      console.error(`Buyer offer ${action} failed for buyer ${buyer.id}, allocation ${id}`, err);
      return buyerJson({ error: 'Something went wrong and nothing was spent. Please try again shortly.' }, { status: 500 });
    }
  };
}
