import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../../../lib/requireAdmin';

// Re-enables a disabled buyer user (owner only), added 2026-12-04 so disabling is no longer
// permanent. Clears disabled_at/disabled_by so a sign-in request passes requestSignInLink's
// `disabled_at IS NULL` filter again, but touches nothing else: in particular it never resets
// session_version. The disable route already bumped session_version and marked every unused
// sign-in link used, and that bump is never undone by re-enabling, so no cookie or link issued
// before the disable can ever become valid again -- the person must sign in again, fresh, to get
// a cookie carrying the current version. The row (and its added_by/disabled_by/disabled_at
// history) is never deleted or reset, so the audit trail survives a disable/enable cycle.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Invalid user.' }, { status: 400 });
  try {
    const db = getDatabase();
    const rows = await db.sql`
      UPDATE buyer_users SET disabled_at = NULL, disabled_by = NULL
       WHERE id = ${id} AND disabled_at IS NOT NULL
      RETURNING id, buyer_id, email
    `;
    if (rows.length === 0) return NextResponse.json({ error: 'No disabled user with that id.' }, { status: 404 });
    await db.sql`
      INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
      VALUES (${auth.session.email}, 'BUYER_USER_ENABLED', 'buyer_user', ${id}, ${JSON.stringify(rows[0])})
    `;
    return NextResponse.json({ enabled: true });
  } catch (err) {
    console.error('Enabling buyer user failed', err);
    return NextResponse.json({ error: 'Failed to enable the buyer user.' }, { status: 500 });
  }
}
