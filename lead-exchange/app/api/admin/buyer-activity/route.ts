import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/requireAdmin';
import { getBuyerActivity } from '../../../../lib/buyerActivity';

// Stage 5: read-only buyer activity overview for admins.
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('response' in auth) return auth.response;
  try {
    return NextResponse.json({ buyers: await getBuyerActivity(getDatabase()) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('Buyer activity failed', err);
    return NextResponse.json({ error: 'Failed to load buyer activity.' }, { status: 500 });
  }
}
