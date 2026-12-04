import { buyerReadRoute, getBalances } from '../../../../lib/buyerDashboard';

export const dynamic = 'force-dynamic';

// Read-only: the signed-in buyer's credit packages and usable credits.
export const GET = buyerReadRoute('balance', (db, ctx) => getBalances(db, ctx.buyer.id));
