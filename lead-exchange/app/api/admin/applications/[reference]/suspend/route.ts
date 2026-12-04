import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '../../../../../../lib/requireAdmin';

type Action = 'suspend' | 'reactivate';

// Owner-only control to suspend or reactivate a buyer business (separate from the PENDING_REVIEW
// decision flow in ../decision). Added 2026-12-04 following the live #125 re-test, which found
// SUSPENDED reachable in the schema and fully covered by the session-ending trigger
// (buyers_end_buyer_user_sessions, 20261203100100) but with no admin-facing way to set it.
//
// Suspending or reactivating relies entirely on that existing trigger to end every buyer_users
// session and unused sign-in link the moment application_status leaves ACTIVE: this route only
// ever changes application_status, never session_version or buyer_login_tokens directly, so the
// one trigger stays the single source of truth for "what happens when a buyer stops being ACTIVE"
// however the status gets there (this route, activation, or anything added later).
//
// Reactivating does NOT restore old sessions: the trigger only fires on the ACTIVE -> non-ACTIVE
// edge, so session_version is never decremented, and every cookie issued before the suspension
// stays permanently invalid. A fresh sign-in is required either way.
const TRANSITIONS: Record<Action, { from: string; to: string; auditAction: string; reasonRequired: boolean }> = {
  suspend: { from: 'ACTIVE', to: 'SUSPENDED', auditAction: 'BUYER_SUSPENDED', reasonRequired: true },
  reactivate: { from: 'SUSPENDED', to: 'ACTIVE', auditAction: 'BUYER_REACTIVATED', reasonRequired: false },
};

export async function POST(req: NextRequest, { params }: { params: { reference: string } }) {
  const auth = await requireOwner(req);
  if ('response' in auth) return auth.response;

  let body: { action?: Action; reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  if (!body.action || !(body.action in TRANSITIONS)) {
    return NextResponse.json({ error: 'action must be one of: suspend, reactivate.' }, { status: 400 });
  }
  const transition = TRANSITIONS[body.action];
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (transition.reasonRequired && !reason) {
    return NextResponse.json({ error: 'A reason is required to suspend a buyer.' }, { status: 400 });
  }

  try {
    const db = getDatabase();
    const buyers = await db.sql`SELECT id, application_status FROM buyers WHERE application_reference = ${params.reference}`;
    if (buyers.length === 0) {
      return NextResponse.json({ error: 'No matching application found.' }, { status: 404 });
    }
    const buyer = buyers[0] as { id: number; application_status: string };
    if (buyer.application_status !== transition.from) {
      return NextResponse.json(
        {
          error: `Cannot ${body.action} a buyer currently in status ${buyer.application_status}.`,
          current_status: buyer.application_status,
        },
        { status: 409 }
      );
    }

    await db.sql`
      UPDATE buyers SET application_status = ${transition.to}, reviewed_by = ${auth.session.email},
        reviewed_at = now(), review_notes = ${reason || null}, updated_at = now()
      WHERE id = ${buyer.id}
    `;

    await db.sql`
      INSERT INTO audit_log (actor, action, entity_type, entity_id, previous_state, new_state)
      VALUES (
        ${auth.session.email}, ${transition.auditAction}, 'buyer', ${buyer.id},
        ${JSON.stringify({ application_status: buyer.application_status })},
        ${JSON.stringify({ application_status: transition.to, reason: reason || null })}
      )
    `;

    return NextResponse.json({ application_status: transition.to });
  } catch (err) {
    console.error('Buyer suspend/reactivate failed', err);
    return NextResponse.json({ error: 'Failed to update the buyer status.' }, { status: 500 });
  }
}
