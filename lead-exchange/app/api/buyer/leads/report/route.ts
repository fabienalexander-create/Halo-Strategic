import { getDatabase } from '@netlify/database';
import { NextRequest, NextResponse } from 'next/server';
import { buyerJson, isSameOriginRequest } from '../../../../../lib/buyerSession';
import { requireBuyer } from '../../../../../lib/requireBuyer';
import { notifyAdminOfReport, ReportError, submitProblemReport } from '../../../../../lib/buyerProblemReports';

// Stage 4: a buyer reports a problem with one of their unlocked leads. The buyer is always the one
// signed in; the claim goes into Fabien's existing review queue.
export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isSameOriginRequest(req)) return buyerJson({ error: 'Request refused.' }, { status: 403 });
  const auth = await requireBuyer(req);
  if ('response' in auth) return auth.response;
  let body: { reference?: unknown; reason_code?: unknown; description?: unknown };
  try { body = await req.json(); } catch { return buyerJson({ error: 'Invalid request.' }, { status: 400 }); }
  const db = getDatabase();
  try {
    const r = await submitProblemReport(db.pool, auth.ctx.buyer, auth.ctx.user,
      { reference: body.reference, reasonCode: body.reason_code, description: body.description });
    await notifyAdminOfReport(db, r.id); // never throws
    return buyerJson({ reported: true }, { status: 201 });
  } catch (err) {
    if (err instanceof ReportError) return buyerJson({ error: err.message }, { status: err.status });
    console.error(`Problem report failed for buyer ${auth.ctx.buyer.id}`, err);
    return buyerJson({ error: 'Something went wrong and nothing was recorded. Please try again shortly.' }, { status: 500 });
  }
}
