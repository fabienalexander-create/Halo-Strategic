import { buyerReadRoute, getTransactions } from '../../../../lib/buyerDashboard';

export const dynamic = 'force-dynamic';

// Read-only: the signed-in buyer's transaction history, built from the ledger.
export const GET = buyerReadRoute('transactions', async (db, ctx) => ({ transactions: await getTransactions(db, ctx.buyer.id) }));
