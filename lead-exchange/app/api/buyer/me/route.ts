import { NextRequest } from 'next/server';
import { requireBuyer } from '../../../../lib/requireBuyer';
import { buyerJson } from '../../../../lib/buyerSession';

export const dynamic = 'force-dynamic';

// Who is signed in, and for which business. Stage 1 shows nothing else: no leads, no money.
export async function GET(req: NextRequest) {
  const auth = await requireBuyer(req);
  if ('response' in auth) return auth.response;
  const { user, buyer } = auth.ctx;
  return buyerJson({
    user: { email: user.email, full_name: user.full_name },
    buyer: { company_name: buyer.company_name, reference: buyer.application_reference },
  });
}
