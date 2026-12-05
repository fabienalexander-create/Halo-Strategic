import { canonicalUrl } from './seo';

type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

// Stage 5: the dashboard link in buyer emails. Only given when someone at the buyer can sign in
// (an enabled buyer user). Never throws: a failed lookup means "no link", never a missing email.

/** The buyer dashboard URL, or null when nobody at this buyer can sign in. */
export async function dashboardUrlFor(db: Db, buyerId: number): Promise<string | null> {
  try {
    const rows = await db.sql`SELECT 1 FROM buyer_users WHERE buyer_id = ${buyerId} AND disabled_at IS NULL LIMIT 1`;
    return Array.isArray(rows) && rows.length > 0 ? canonicalUrl('/account') : null;
  } catch {
    return null;
  }
}

/** Same, for the buyer an allocation belongs to. */
export async function dashboardUrlForAllocation(db: Db, allocationId: number): Promise<string | null> {
  try {
    const rows = await db.sql`
      SELECT 1 FROM lead_allocations la JOIN buyer_users u ON u.buyer_id = la.buyer_id
       WHERE la.id = ${allocationId} AND u.disabled_at IS NULL LIMIT 1`;
    return Array.isArray(rows) && rows.length > 0 ? canonicalUrl('/account') : null;
  } catch {
    return null;
  }
}
