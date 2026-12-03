import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { requestSignInLink, sendWithResend } from '../../../../../lib/buyerAccounts';
import { isSameOriginRequest } from '../../../../../lib/buyerSession';
import { signInIpLimited } from '../../../../../lib/buyerRateLimit';

// Buyer sign-in, step 1: email a single-use link. The response is identical whether or not the
// address belongs to a buyer user, is rate limited, or the email failed, so the form can't reveal
// who Halo's buyers are.
const SAME_RESPONSE = { message: "If that email belongs to a Halo Lead Exchange account, we've sent a sign-in link. It works once and expires in 15 minutes." };

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) return NextResponse.json({ error: 'Request refused.' }, { status: 403 });
  const ip = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for') ?? 'unknown';
  let body: { email?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (signInIpLimited(ip)) return NextResponse.json(SAME_RESPONSE);
  try {
    const outcome = await requestSignInLink(getDatabase(), body.email, ip, sendWithResend);
    if (outcome === 'send_failed') console.error('Buyer sign-in link could not be emailed');
  } catch (err) {
    console.error('Buyer sign-in request failed', err);
  }
  return NextResponse.json(SAME_RESPONSE);
}
