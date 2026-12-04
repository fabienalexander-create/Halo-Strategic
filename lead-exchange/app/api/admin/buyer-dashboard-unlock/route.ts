import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../lib/requireAdmin';

// The per-buyer switch for dashboard offers (stage 3). Owner only. Off for every buyer by default;
// switching it off stops new offers but leaves open ones to run out or be withdrawn.
export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;
  let body: { buyer_id?: unknown; enabled?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 }); }
  if (!Number.isInteger(body.buyer_id) || typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'buyer_id and enabled (true or false) are required.' }, { status: 400 });
  }
  try {
    const db = getDatabase();
    const rows = await db.sql`
      UPDATE buyers SET dashboard_unlock_enabled = ${body.enabled}, updated_at = now()
       WHERE id = ${body.buyer_id} AND (application_status = 'ACTIVE' OR ${body.enabled} = false)
      RETURNING id, company_name, dashboard_unlock_enabled`;
    if (rows.length === 0) return NextResponse.json({ error: 'No active buyer with that id.' }, { status: 404 });
    await db.sql`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state)
                 VALUES (${auth.session.email}, 'BUYER_DASHBOARD_UNLOCK_SET', 'buyer', ${body.buyer_id}, ${JSON.stringify({ enabled: body.enabled })})`;
    return NextResponse.json(rows[0]);
  } catch (err) {
    console.error('Setting dashboard unlock failed', err);
    return NextResponse.json({ error: 'Failed to update the buyer.' }, { status: 500 });
  }
}
