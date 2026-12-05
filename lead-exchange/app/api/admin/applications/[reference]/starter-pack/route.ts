import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../../../lib/requireAdmin';
import { sendBuyerLive } from '../../../../../../lib/buyerOnboardingEmail';

// OWNER ONLY. Saves the starter pack agreed with this buyer: how many leads, the amount, and the
// individual Tide payment link Fabien created for exactly that pack. This records no payment and
// adds no credits: credits only ever come from a package recorded after checking Tide.
// If the buyer is already active and has no package yet, "You're live" goes out now (once).
export async function POST(req: NextRequest, { params }: { params: { reference: string } }) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;

  let body: { leads?: unknown; amount?: unknown; payment_url?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 }); }

  const leads = Number(body.leads);
  const amount = Number(body.amount);
  const url = typeof body.payment_url === 'string' ? body.payment_url.trim() : '';
  if (!Number.isInteger(leads) || leads <= 0) return NextResponse.json({ error: 'Leads in the starter pack must be a whole number above 0.' }, { status: 400 });
  if (typeof body.amount !== 'number' || !Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: 'Amount must be a number of 0 or more.' }, { status: 400 });
  let parsed: URL | null = null;
  try { parsed = new URL(url); } catch { /* handled below */ }
  if (!parsed || parsed.protocol !== 'https:' || /\s/.test(url)) {
    return NextResponse.json({ error: 'Paste the full Tide payment link, starting with https://.' }, { status: 400 });
  }

  try {
    const db = getDatabase();
    const rows = await db.sql`
      UPDATE buyers SET starter_pack_leads = ${leads}, starter_pack_amount = ${amount}, starter_pack_payment_url = ${url},
             starter_pack_set_by = ${auth.session.email}, starter_pack_set_at = now(), updated_at = now()
       WHERE application_reference = ${params.reference}
       RETURNING id, application_status`;
    if (rows.length === 0) return NextResponse.json({ error: 'No matching application found.' }, { status: 404 });
    const buyerId = rows[0].id as number;
    await db.sql`
      INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
      VALUES (${auth.session.email}, 'BUYER_STARTER_PACK_SET', 'buyer', ${buyerId}, ${JSON.stringify({ leads, amount, payment_url: url })})`;
    const email = await sendBuyerLive(db, buyerId);
    return NextResponse.json({ saved: true, live_email: email });
  } catch (err) {
    console.error('Saving starter pack failed', err);
    return NextResponse.json({ error: 'Failed to save the starter pack.' }, { status: 500 });
  }
}
