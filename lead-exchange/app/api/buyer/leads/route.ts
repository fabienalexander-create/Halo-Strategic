import { buyerReadRoute, getUnlockedLeads } from '../../../../lib/buyerDashboard';

export const dynamic = 'force-dynamic';

// Read-only: leads released to the signed-in buyer, with full details (unless the homeowner has
// since withdrawn agreement).
export const GET = buyerReadRoute('leads', async (db, ctx) => ({ leads: await getUnlockedLeads(db, ctx.buyer.id) }));
