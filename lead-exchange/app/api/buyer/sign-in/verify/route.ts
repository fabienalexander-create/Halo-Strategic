import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { consumeSignInToken } from '../../../../../lib/buyerAccounts';
import { BUYER_SESSION_COOKIE_NAME, BUYER_SESSION_COOKIE_OPTIONS, createBuyerSessionToken, isSameOriginRequest } from '../../../../../lib/buyerSession';

// Buyer sign-in, step 2. The emailed link opens a page that POSTs the token here when the buyer
// presses "Sign in", so an email scanner that merely opens the link can't use it up.
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ error: 'Request refused.' }, { status: 403 });
  let body: { token?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  try {
    const result = await consumeSignInToken(getDatabase(), body.token);
    if (!result.ok) {
      return NextResponse.json({ error: 'This sign-in link has expired or has already been used. Request a new one.' }, { status: 401 });
    }
    const res = NextResponse.json({ signedIn: true });
    res.cookies.set(BUYER_SESSION_COOKIE_NAME, createBuyerSessionToken(result.user), BUYER_SESSION_COOKIE_OPTIONS);
    return res;
  } catch (err) {
    console.error('Buyer sign-in verification failed', err);
    return NextResponse.json({ error: 'Sign-in is unavailable right now. Please try again shortly.' }, { status: 503 });
  }
}
