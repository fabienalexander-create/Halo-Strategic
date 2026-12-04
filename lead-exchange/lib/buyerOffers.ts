import { categoryLabel } from './industries';
import { leadReference } from './buyerDashboard';

// Buyer dashboard, stage 3 (prepared 2026-12-03, NOT approved for production): Fabien offers a
// verified enquiry to a switched-on buyer; one of that buyer's users unlocks it with a credit, or
// declines it. The money rules stay in the database: attaching a package makes the existing guard
// lock the package and deduct one credit; inserting the delivery makes the existing release check
// confirm the allocation is PURCHASED, paid for (here: by a package) and the homeowner hasn't
// withdrawn. This code never computes a balance and never bypasses a trigger: it asks, and the
// database decides. Any refusal rolls the whole transaction back, so no credit is spent.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }>; release: () => void };
export type Pool = { connect: () => Promise<Client> };

export const OFFER_HOURS = 24; // Fabien, 3 December 2026: offers stay open 24 hours

export class OfferError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function friendly(err: unknown): OfferError | null {
  const message = err instanceof Error ? err.message : '';
  const code = (err as { code?: string }).code;
  if (/expired at/.test(message)) return new OfferError('This offer has expired, so nothing was spent.', 409);
  if (/withdrew consent|has been withdrawn/.test(message)) return new OfferError('This lead is no longer available, so nothing was spent.', 409);
  if (/expired on .*credits cannot be used/.test(message)) return new OfferError('No usable credits left, so nothing was spent.', 409);
  if (code === '23514') return new OfferError('No usable credits left, so nothing was spent.', 409);
  if (code === '23505') return new OfferError('This conflicts with an existing allocation for this lead and was not saved.', 409);
  if (code === 'P0001' && message) return new OfferError(message, 409);
  return null;
}

async function inTransaction<T>(pool: Pool, work: (client: Client) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof OfferError) throw err;
    throw friendly(err) ?? err;
  } finally {
    client.release();
  }
}

// ---------- Admin ----------

export async function createCreditOffer(pool: Pool, actor: string, input: { leadId: number; buyerId: number }) {
  if (!Number.isInteger(input.leadId) || !Number.isInteger(input.buyerId)) throw new OfferError('Choose a lead and a buyer.', 400);
  return inTransaction(pool, async (c) => {
    const lead = (await c.query(`SELECT id, status, lead_type FROM leads WHERE id = $1 FOR UPDATE`, [input.leadId])).rows[0];
    if (!lead) throw new OfferError('No such lead.', 404);
    if (!['NEW', 'QUALIFIED', 'AVAILABLE', 'RESERVED'].includes(lead.status)) throw new OfferError(`This lead is ${lead.status} and cannot be offered.`, 409);
    if (lead.lead_type !== 'VERIFIED_ENQUIRY') throw new OfferError('Only verified enquiries can be offered for a credit. Use the allocate screen for booked appointments.', 409);
    const buyer = (await c.query(`SELECT id, company_name, application_status, dashboard_unlock_enabled, exclusivity_arrangement FROM buyers WHERE id = $1`, [input.buyerId])).rows[0];
    if (!buyer) throw new OfferError('No such buyer.', 404);
    if (buyer.application_status !== 'ACTIVE' || !buyer.dashboard_unlock_enabled) throw new OfferError('This buyer is not switched on for dashboard offers.', 409);
    const conf = (await c.query(
      `SELECT id FROM homeowner_confirmations WHERE lead_id = $1 AND buyer_id = $2 AND withdrawn_at IS NULL ORDER BY id DESC LIMIT 1`,
      [input.leadId, input.buyerId])).rows[0];
    if (!conf) throw new OfferError('Record the homeowner\'s agreement to be introduced to this business first.', 409);
    await c.query(`UPDATE lead_allocations SET status = 'EXPIRED', decided_at = now()
                    WHERE lead_id = $1 AND status = 'OFFERED' AND reservation_expires_at <= now()`, [input.leadId]);
    const live = await c.query(`SELECT 1 FROM lead_allocations WHERE lead_id = $1 AND buyer_id = $2 AND status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')`, [input.leadId, input.buyerId]);
    if (live.rows.length > 0) throw new OfferError('This buyer already has this lead, or an open offer for it.', 409);
    // A lead held exclusively (an open exclusive offer or an exclusive sale) is offered to nobody
    // else. The database only blocks an exclusive allocation next to others, not a shared one next
    // to an exclusive one, so this check is made here for offers.
    const exclusive = await c.query(`SELECT 1 FROM lead_allocations WHERE lead_id = $1 AND allocation_type = 'EXCLUSIVE_WINDOW' AND status IN ('OFFERED', 'ACCEPTED', 'PURCHASED')`, [input.leadId]);
    if (exclusive.rows.length > 0) throw new OfferError('Another buyer holds this lead exclusively, so it cannot be offered to anyone else.', 409);
    const allocationType = buyer.exclusivity_arrangement === 'exclusive' ? 'EXCLUSIVE_WINDOW' : 'SHARED';
    const row = (await c.query(
      `INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, allocation_sequence, status, notified_at,
                                     reservation_expires_at, homeowner_confirmation_id, offered_for_credit, offered_by)
       VALUES ($1, $2, $3, $4, 'OFFERED', now(), now() + make_interval(hours => $5), $6, true, $7)
       RETURNING id, reservation_expires_at`,
      [input.leadId, input.buyerId, allocationType, allocationType === 'EXCLUSIVE_WINDOW' ? 1 : null, OFFER_HOURS, conf.id, actor])).rows[0];
    await c.query(`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state) VALUES ($1, 'CREDIT_OFFER_MADE', 'lead_allocation', $2, $3)`,
      [actor, row.id, JSON.stringify({ lead_id: input.leadId, buyer_id: input.buyerId, expires_at: row.reservation_expires_at })]);
    return { id: row.id as number, expires_at: row.reservation_expires_at, buyer: buyer.company_name as string };
  });
}

export async function withdrawCreditOffer(pool: Pool, actor: string, allocationId: number) {
  return inTransaction(pool, async (c) => {
    const r = await c.query(
      `UPDATE lead_allocations SET status = 'SUPERSEDED', decided_at = now()
        WHERE id = $1 AND offered_for_credit AND status = 'OFFERED' RETURNING id`, [allocationId]);
    if (r.rows.length === 0) throw new OfferError('No open offer with that id.', 404);
    await c.query(`INSERT INTO audit_log (actor, action, entity_type, entity_id) VALUES ($1, 'CREDIT_OFFER_WITHDRAWN', 'lead_allocation', $2)`, [actor, allocationId]);
    return { withdrawn: true };
  });
}

export async function listCreditOffersForAdmin(pool: Pool) {
  const c = await pool.connect();
  try {
    await c.query(`UPDATE lead_allocations SET status = 'EXPIRED', decided_at = now()
                    WHERE offered_for_credit AND status = 'OFFERED' AND reservation_expires_at <= now()`);
    const r = await c.query(
      `SELECT la.id, la.lead_id, la.status, la.reservation_expires_at, la.created_at, la.decided_at, la.offered_by,
              b.company_name, u.full_name AS accepted_by
         FROM lead_allocations la JOIN buyers b ON b.id = la.buyer_id
         LEFT JOIN buyer_users u ON u.id = la.accepted_by_buyer_user_id
        WHERE la.offered_for_credit
        ORDER BY la.created_at DESC LIMIT 200`);
    return r.rows.map((x) => ({ ...x, reference: leadReference(x.lead_id) }));
  } finally {
    c.release();
  }
}

// ---------- Buyer ----------
// Every function takes the buyer from the session (requireBuyer), never from the request.

export async function listOpenOffers(pool: Pool, buyerId: number) {
  const c = await pool.connect();
  try {
    await c.query(`UPDATE lead_allocations SET status = 'EXPIRED', decided_at = now()
                    WHERE buyer_id = $1 AND offered_for_credit AND status = 'OFFERED' AND reservation_expires_at <= now()`, [buyerId]);
    // Redacted preview only: no name, phone, email or full postcode is selected.
    const r = await c.query(
      `SELECT la.id, la.lead_id, la.reservation_expires_at, l.property_type, l.service_requirement, i.slug AS industry_slug,
              split_part(trim(l.postcode), ' ', 1) AS area
         FROM lead_allocations la JOIN leads l ON l.id = la.lead_id JOIN industries i ON i.id = l.industry_id
        WHERE la.buyer_id = $1 AND la.offered_for_credit AND la.status = 'OFFERED' AND la.reservation_expires_at > now()
        ORDER BY la.reservation_expires_at`, [buyerId]);
    return r.rows.map((x) => ({
      id: x.id as number,
      reference: leadReference(x.lead_id),
      service: categoryLabel(x.industry_slug),
      area: x.area as string,
      property_type: x.property_type as string,
      work_required: x.service_requirement as string,
      cost: '1 credit',
      expires_at: x.reservation_expires_at,
    }));
  } finally {
    c.release();
  }
}

export interface UnlockResult { allocationId: number; leadId: number; packageId: number; deliveredTo: string }

/**
 * Unlocks an offer with one credit, in one transaction: the offer row is locked, a usable package
 * of the right lead type is chosen (the one expiring soonest; packages with no expiry last), the
 * allocation becomes PURCHASED with that package (the guard deducts the credit), and the delivery
 * is recorded (the release check runs). If any rule refuses, nothing is spent.
 */
export async function unlockOffer(pool: Pool, buyer: { id: number; contactEmail: string }, user: { id: number; email: string }, allocationId: number): Promise<UnlockResult> {
  if (!Number.isInteger(allocationId) || allocationId <= 0) throw new OfferError('No such offer.', 404);
  return inTransaction(pool, async (c) => {
    const a = (await c.query(
      `SELECT id, lead_id, status, reservation_expires_at, accepted_by_buyer_user_id FROM lead_allocations
        WHERE id = $1 AND buyer_id = $2 AND offered_for_credit FOR UPDATE`, [allocationId, buyer.id])).rows[0];
    if (!a) throw new OfferError('No such offer.', 404); // another buyer's offer looks the same as none
    if (a.status === 'PURCHASED') throw new OfferError('Already unlocked. The details are under Your leads.', 409);
    if (a.status !== 'OFFERED') throw new OfferError('This offer is no longer open.', 409);
    if (new Date(a.reservation_expires_at).getTime() <= Date.now()) throw new OfferError('This offer has expired, so nothing was spent.', 409);
    const pkg = (await c.query(
      `SELECT id FROM buyer_packages
        WHERE buyer_id = $1 AND lead_type = 'VERIFIED_ENQUIRY'
          AND (expires_at IS NULL OR expires_at > now())
          AND leads_included - leads_used - credits_refunded > 0
        ORDER BY expires_at ASC NULLS LAST, id ASC
        LIMIT 1 FOR UPDATE`, [buyer.id])).rows[0];
    if (!pkg) throw new OfferError('No usable credits left, so nothing was spent.', 409);
    await c.query(
      `UPDATE lead_allocations SET status = 'PURCHASED', package_id = $2, accepted_by_buyer_user_id = $3, decided_at = now() WHERE id = $1`,
      [allocationId, pkg.id, user.id]);
    await c.query(
      `INSERT INTO deliveries (lead_allocation_id, delivery_method, delivered_to_email, delivered_at, status) VALUES ($1, 'dashboard', $2, now(), 'SENT')`,
      [allocationId, user.email]);
    await c.query(`UPDATE leads SET status = 'DELIVERED' WHERE id = $1`, [a.lead_id]);
    await c.query(`INSERT INTO audit_log (actor, action, entity_type, entity_id, new_state) VALUES ($1, 'CREDIT_OFFER_UNLOCKED', 'lead_allocation', $2, $3)`,
      [`buyer_user:${user.id}`, allocationId, JSON.stringify({ buyer_id: buyer.id, package_id: pkg.id })]);
    return { allocationId, leadId: a.lead_id as number, packageId: pkg.id as number, deliveredTo: buyer.contactEmail };
  });
}

export async function declineOffer(pool: Pool, buyerId: number, user: { id: number }, allocationId: number) {
  if (!Number.isInteger(allocationId) || allocationId <= 0) throw new OfferError('No such offer.', 404);
  return inTransaction(pool, async (c) => {
    const r = await c.query(
      `UPDATE lead_allocations SET status = 'DECLINED', decided_at = now()
        WHERE id = $1 AND buyer_id = $2 AND offered_for_credit AND status = 'OFFERED' RETURNING id`, [allocationId, buyerId]);
    if (r.rows.length === 0) throw new OfferError('This offer is no longer open.', 409);
    await c.query(`INSERT INTO audit_log (actor, action, entity_type, entity_id) VALUES ($1, 'CREDIT_OFFER_DECLINED', 'lead_allocation', $2)`, [`buyer_user:${user.id}`, allocationId]);
    return { declined: true };
  });
}
