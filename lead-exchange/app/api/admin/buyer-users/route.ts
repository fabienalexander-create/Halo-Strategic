import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, requireOwner } from '../../../../lib/requireAdmin';
import { normaliseEmail } from '../../../../lib/buyerSession';

export const dynamic = 'force-dynamic';

// Buyer dashboard, stage 1 (2026-12-03): the people allowed to sign in for each buyer. Any admin
// can see the list; only the owner can add someone. Adding a user sends nothing: the person signs
// in themselves from the sign-in page.
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if ('response' in auth) return auth.response;
  try {
    const rows = await getDatabase().sql`
      SELECT u.id, u.buyer_id, b.company_name, b.application_status, u.email, u.full_name, u.added_by, u.created_at,
             u.disabled_at, u.disabled_by, u.last_sign_in_at
        FROM buyer_users u JOIN buyers b ON b.id = u.buyer_id
       ORDER BY b.company_name, u.created_at
    `;
    return NextResponse.json({ users: rows });
  } catch (err) {
    console.error('Listing buyer users failed', err);
    return NextResponse.json({ error: 'Failed to list buyer users.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  let body: { buyer_id?: unknown; email?: unknown; full_name?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  const email = normaliseEmail(body.email);
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  if (!Number.isInteger(body.buyer_id)) return NextResponse.json({ error: 'Choose a buyer.' }, { status: 400 });
  if (!email) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  if (!fullName || fullName.length > 120) return NextResponse.json({ error: 'Enter the person\'s name.' }, { status: 400 });

  try {
    const db = getDatabase();
    const buyers = await db.sql`SELECT id, application_status FROM buyers WHERE id = ${body.buyer_id}`;
    if (buyers.length === 0) return NextResponse.json({ error: 'No matching buyer found.' }, { status: 404 });
    if (buyers[0].application_status !== 'ACTIVE') {
      return NextResponse.json({ error: 'Users can only be added for an ACTIVE buyer.' }, { status: 409 });
    }
    const inserted = await db.sql`
      INSERT INTO buyer_users (buyer_id, email, full_name, added_by)
      VALUES (${body.buyer_id}, ${email}, ${fullName}, ${auth.session.email})
      ON CONFLICT (email) DO NOTHING
      RETURNING id, buyer_id, email, full_name
    `;
    if (inserted.length === 0) {
      return NextResponse.json({ error: 'That email already has an account. If it is disabled, use Enable on their row instead of adding them again. Each email can sign in for one buyer only.' }, { status: 409 });
    }
    const user = inserted[0];
    await db.sql`
      INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
      VALUES (${auth.session.email}, 'BUYER_USER_ADDED', 'buyer_user', ${user.id}, ${JSON.stringify(user)})
    `;
    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    console.error('Adding buyer user failed', err);
    return NextResponse.json({ error: 'Failed to add the buyer user.' }, { status: 500 });
  }
}
