import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { BUYER_SESSION_COOKIE_NAME, BUYER_SESSION_COOKIE_OPTIONS, getBuyerSession, isSameOriginRequest } from '../../../../lib/buyerSession';

// Signs out everywhere: clears this browser's cookie and bumps the user's session_version, so every
// cookie issued before now (including a stolen copy) stops working. Only a current cookie can bump
// it, so a stale cookie can't sign out a newer session.
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ error: 'Request refused.' }, { status: 403 });
  const session = getBuyerSession(req);
  let revoked = true;
  if (session) {
    try {
      const db = getDatabase();
      const rows = await db.sql`
        UPDATE buyer_users SET session_version = session_version + 1
         WHERE id = ${session.buyerUserId} AND session_version = ${session.sessionVersion}
        RETURNING id
      `;
      if (rows.length > 0) {
        await db.sql`INSERT INTO audit_log (actor, action, entity_type, entity_id) VALUES (${`buyer_user:${session.buyerUserId}`}, 'BUYER_USER_SIGNED_OUT', 'buyer_user', ${session.buyerUserId})`;
      }
    } catch (err) {
      console.error('Buyer sign-out revocation failed', err);
      revoked = false;
    }
  }
  const res = NextResponse.json(revoked ? { signedOut: true } : { signedOut: true, sessionRevoked: false }, { status: revoked ? 200 : 503 });
  res.cookies.set(BUYER_SESSION_COOKIE_NAME, '', { ...BUYER_SESSION_COOKIE_OPTIONS, maxAge: 0 });
  return res;
}
