// Buyer dashboard stage 5: one read-only overview of how each buyer is using the dashboard, for
// oversight. Nothing here changes data; disabling a user stays on the Buyer Dashboard Access page.
type Db = { sql: (strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<Array<Record<string, unknown>>> };

export async function getBuyerActivity(db: Db) {
  const rows = await db.sql`
    SELECT b.id, b.company_name, b.application_reference, b.application_status, b.dashboard_unlock_enabled,
           coalesce((SELECT sum(credits_remaining) FILTER (WHERE NOT expired) FROM package_balances pb WHERE pb.buyer_id = b.id), 0)::int AS credits_remaining,
           (SELECT count(*) FROM lead_allocations la WHERE la.buyer_id = b.id AND la.accepted_by_buyer_user_id IS NOT NULL
               AND la.decided_at > now() - interval '30 days')::int AS unlocks_30d,
           (SELECT max(la.decided_at) FROM lead_allocations la WHERE la.buyer_id = b.id AND la.accepted_by_buyer_user_id IS NOT NULL) AS last_unlock_at,
           (SELECT count(*) FROM lead_allocations la WHERE la.buyer_id = b.id AND la.offered_for_credit AND la.status = 'OFFERED'
               AND la.reservation_expires_at > now())::int AS open_offers,
           (SELECT count(*) FROM replacement_requests r WHERE r.requested_by_buyer_id = b.id
               AND (r.status = 'PENDING_ADMIN_REVIEW' OR (r.status = 'APPROVED' AND r.resolution IS NULL)))::int AS open_reports,
           coalesce((SELECT json_agg(json_build_object('email', u.email, 'name', u.full_name, 'disabled_at', u.disabled_at,
                                                       'last_sign_in_at', u.last_sign_in_at) ORDER BY u.id)
                       FROM buyer_users u WHERE u.buyer_id = b.id), '[]'::json) AS users
      FROM buyers b
     WHERE b.application_status IN ('ACTIVE', 'SUSPENDED')
     ORDER BY b.application_status, b.company_name`;
  return rows.map((r) => ({
    id: r.id as number,
    company_name: r.company_name as string,
    reference: r.application_reference as string,
    status: r.application_status as string,
    dashboard_offers_on: r.dashboard_unlock_enabled as boolean,
    credits_remaining: r.credits_remaining as number,
    unlocks_30d: r.unlocks_30d as number,
    last_unlock_at: (r.last_unlock_at as string | null) ?? null,
    open_offers: r.open_offers as number,
    open_reports: r.open_reports as number,
    users: r.users as Array<{ email: string; name: string; disabled_at: string | null; last_sign_in_at: string | null }>,
  }));
}
