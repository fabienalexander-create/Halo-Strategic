import { getDatabase } from '@netlify/database';
import { NextRequest } from 'next/server';
import { requestSignInLink, sendWithResend } from '../../../../../lib/buyerAccounts';
import { buyerJson, buyerSignInConfigured, isSameOriginRequest } from '../../../../../lib/buyerSession';
import { padToMinimum, signInIpLimited } from '../../../../../lib/buyerRateLimit';

// Buyer sign-in, step 1: email a single-use link. The response is identical, and takes at least
// the same time, whether or not the address belongs to a buyer user, is rate limited, the email
// failed, or sign-in isn't configured, so the form can't reveal who Halo's buyers are.
const SAME_RESPONSE = { message: "If that email belongs to a Halo Lead Exchange account, we've sent a sign-in link. It works once and expires in 15 minutes." };

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  if (!isSameOriginRequest(req)) return buyerJson({ error: 'Request refused.' }, { status: 403 });
  const ip = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for') ?? 'unknown';
  let body: { email?: unknown };
  try {
    body = await req.json();
  } catch {
    return buyerJson({ error: 'Invalid request.' }, { status: 400 });
  }
  if (!signInIpLimited(ip)) {
    if (!buyerSignInConfigured()) {
      // Without a valid buyer secret nobody could finish signing in, so send nothing.
      console.error('Buyer sign-in requested but BUYER_SESSION_SECRET is not configured; no link sent');
    } else {
      try {
        const outcome = await requestSignInLink(getDatabase(), body.email, ip, sendWithResend);
        if (outcome === 'send_failed') console.error('Buyer sign-in link could not be emailed');
      } catch (err) {
        console.error('Buyer sign-in request failed', err);
      }
    }
  }
  await padToMinimum(startedAt);
  return buyerJson(SAME_RESPONSE);
}
