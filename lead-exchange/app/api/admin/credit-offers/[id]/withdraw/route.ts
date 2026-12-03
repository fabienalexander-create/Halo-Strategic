import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../../../lib/requireAdmin';
import { OfferError, Pool, withdrawCreditOffer } from '../../../../../../lib/buyerOffers';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  try {
    return NextResponse.json(await withdrawCreditOffer((getDatabase() as unknown as { pool: Pool }).pool, auth.session.email, Number(params.id)));
  } catch (err) {
    if (err instanceof OfferError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('Withdrawing credit offer failed', err);
    return NextResponse.json({ error: 'Failed to withdraw the offer.' }, { status: 500 });
  }
}
