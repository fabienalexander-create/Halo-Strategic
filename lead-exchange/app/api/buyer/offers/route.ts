import { getDatabase } from '@netlify/database';
import { buyerReadRoute } from '../../../../lib/buyerDashboard';
import { listOpenOffers, Pool } from '../../../../lib/buyerOffers';

export const dynamic = 'force-dynamic';

// Open credit offers for the signed-in buyer: a redacted preview only (area, property, work, expiry).
export const GET = buyerReadRoute('offers', async (_db, ctx) => ({
  offers: await listOpenOffers((getDatabase() as unknown as { pool: Pool }).pool, ctx.buyer.id),
}));
