import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requireOwner } from '../../../../lib/requireAdmin';
import { createCreditOffer, listCreditOffersForAdmin, OfferError, Pool } from '../../../../lib/buyerOffers';

export const dynamic = 'force-dynamic';
const pool = () => (getDatabase() as unknown as { pool: Pool }).pool;

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('response' in auth) return auth.response;
  try {
    const db = getDatabase();
    const buyers = await db.sql`SELECT id, company_name, dashboard_unlock_enabled FROM buyers WHERE application_status = 'ACTIVE' ORDER BY company_name`;
    return NextResponse.json({ offers: await listCreditOffersForAdmin(pool()), buyers });
  } catch (err) {
    console.error('Listing credit offers failed', err);
    return NextResponse.json({ error: 'Failed to list offers.' }, { status: 500 });
  }
}

// Owner only: an offer puts a lead in front of a buyer who can then spend a credit on it.
export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  let body: { lead_id?: unknown; buyer_id?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 }); }
  try {
    const r = await createCreditOffer(pool(), auth.session.email, { leadId: Number(body.lead_id), buyerId: Number(body.buyer_id) });
    return NextResponse.json(r, { status: 201 });
  } catch (err) {
    if (err instanceof OfferError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('Creating credit offer failed', err);
    return NextResponse.json({ error: 'Failed to make the offer.' }, { status: 500 });
  }
}
