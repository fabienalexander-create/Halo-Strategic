import { getDatabase } from '@netlify/database';
import { NextRequest } from 'next/server';
import { consumeSignInToken } from '../../../../../lib/buyerAccounts';
import { BUYER_SESSION_COOKIE_NAME, BUYER_SESSION_COOKIE_OPTIONS, buyerJson, buyerSignInConfigured, createBuyerSessionToken, isSameOriginRequest } from '../../../../../lib/buyerSession';

// Buyer sign-in, step 2. The emailed link opens a page that POSTs the token here when the buyer
// presses "Sign in", so an email scanner that merely opens the link can't use it up.
export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return buyerJson({ error: 'Request refused.' }, { status: 403 });
  // Checked BEFORE the link is used, so a missing setting never burns a valid link.
  if (!buyerSignInConfigured()) {
    return buyerJson({ error: 'Sign-in is unavailable right now. Please try again shortly.' }, { status: 503 });
  }
  let body: { token?: unknown };
  try {
    body = await req.json();
  } catch {
    return buyerJson({ error: 'Invalid request.' }, { status: 400 });
  }
  try {
    const result = await consumeSignInToken(getDatabase(), body.token);
    if (!result.ok) {
      return buyerJson({ error: 'This sign-in link has expired or has already been used. Request a new one.' }, { status: 401 });
    }
    const res = buyerJson({ signedIn: true });
    res.cookies.set(BUYER_SESSION_COOKIE_NAME, createBuyerSessionToken(result.user), BUYER_SESSION_COOKIE_OPTIONS);
    return res;
  } catch (err) {
    console.error('Buyer sign-in verification failed', err);
    return buyerJson({ error: 'Sign-in is unavailable right now. Please try again shortly.' }, { status: 503 });
  }
}
