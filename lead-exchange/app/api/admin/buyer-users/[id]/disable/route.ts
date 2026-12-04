import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../../../lib/requireAdmin';

// Disables a buyer user (owner only). Their sessions end on their next request (session_version
// is bumped and requireBuyer refuses disabled users), and any unused sign-in links stop working.
// The row stays as history.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid user.' }, { status: 400 });
  try {
    const db = getDatabase();
    const rows = await db.sql`
      UPDATE buyer_users SET disabled_at = now(), disabled_by = ${auth.session.email}, session_version = session_version + 1
       WHERE id = ${id} AND disabled_at IS NULL
      RETURNING id, buyer_id, email
    `;
    if (rows.length === 0) return NextResponse.json({ error: 'No active user with that id.' }, { status: 404 });
    await db.sql`UPDATE buyer_login_tokens SET used_at = now() WHERE buyer_user_id = ${id} AND used_at IS NULL`;
    await db.sql`
      INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
      VALUES (${auth.session.email}, 'BUYER_USER_DISABLED', 'buyer_user', ${id}, ${JSON.stringify(rows[0])})
    `;
    return NextResponse.json({ disabled: true });
  } catch (err) {
    console.error('Disabling buyer user failed', err);
    return NextResponse.json({ error: 'Failed to disable the buyer user.' }, { status: 500 });
  }
}
