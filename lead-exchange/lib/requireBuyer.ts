import './dbNoStore'; // every access check reads the live row, never a cached one
import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { buyerJson, getBuyerSession, BuyerSessionPayload } from './buyerSession';

export interface BuyerContext {
  session: BuyerSessionPayload;
  user: { id: number; email: string; full_name: string };
  buyer: { id: number; company_name: string; application_reference: string };
}

/**
 * Call at the top of every /api/buyer/* route. The ONLY source of "which buyer" is this function:
 * routes must never take a buyer id from the request. The signed cookie proves who signed in; on
 * every request the user and the buyer are re-read from the database and the session is refused
 * if the user is disabled, the buyer is no longer ACTIVE, the email changed, or the user signed
 * out since (session_version). Database errors fail closed.
 */
export async function requireBuyer(req: NextRequest): Promise<{ ctx: BuyerContext } | { response: NextResponse }> {
  let session: BuyerSessionPayload | null;
  try {
    session = getBuyerSession(req);
  } catch (err) {
    // BUYER_SESSION_SECRET missing or equal to the admin secret: fail closed, clearly.
    console.error('Buyer sign-in is not configured', err);
    return { response: buyerJson({ error: 'Sign-in is unavailable right now.' }, { status: 503 }) };
  }
  const unauthenticated = { response: buyerJson({ error: 'Not signed in.' }, { status: 401 }) };
  if (!session) return unauthenticated;

  let rows: Array<Record<string, unknown>>;
  try {
    const db = getDatabase();
    rows = await db.sql`
      SELECT u.id, u.email, u.full_name, u.session_version, u.disabled_at, u.buyer_id,
             b.company_name, b.application_reference, b.application_status
      FROM buyer_users u JOIN buyers b ON b.id = u.buyer_id
      WHERE u.id = ${session.buyerUserId}
    `;
  } catch (err) {
    console.error('Buyer session revalidation failed', err);
    return { response: buyerJson({ error: 'Unable to verify your access.' }, { status: 503 }) };
  }
  const live = rows[0];
  if (
    !live ||
    live.disabled_at !== null ||
    live.application_status !== 'ACTIVE' ||
    live.email !== session.email ||
    live.buyer_id !== session.buyerId ||
    live.session_version !== session.sessionVersion
  ) {
    return unauthenticated;
  }
  return {
    ctx: {
      session,
      user: { id: live.id as number, email: live.email as string, full_name: live.full_name as string },
      buyer: { id: live.buyer_id as number, company_name: live.company_name as string, application_reference: live.application_reference as string },
    },
  };
}
