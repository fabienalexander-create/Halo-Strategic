import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

// Buyer dashboard stage 5: oversight (Fabien approved 2026-12-05): the admin buyer-activity page and
// the dashboard link in buyer lead emails. Real, local, throwaway
// Postgres (skipped unless TEST_PG_ADMIN_URL is set; refuses non-local hosts). Resend is replaced
// by a recorder, so no real email is sent. Placeholder people only.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const ORIGIN = 'http://localhost';

const holder = vi.hoisted(() => ({ db: null as unknown, sent: [] as Array<{ to: string; subject: string; text: string }> }));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: async (m: { to: string; subject: string; text: string }) => { holder.sent.push({ to: m.to, subject: m.subject, text: m.text }); return { data: { id: 'test' }, error: null }; } };
  },
}));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'owner@halostrategic.com', role: 'owner' } })),
  requireOwner: vi.fn(async () => ({ session: { adminId: 1, email: 'owner@halostrategic.com', role: 'owner' } })),
}));
void NextResponse;

describe.skipIf(!adminUrl)('buyer dashboard stage 5: oversight (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_activity`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let industryId: number;
  let seq = 0;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];
  const ref = (leadId: number) => `HLX-LEAD-${String(leadId).padStart(6, '0')}`;

  function req(path: string, opts: { body?: unknown; cookie?: string; origin?: string | null; method?: string } = {}) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    if (opts.cookie) headers.cookie = `halo_buyer_session=${opts.cookie}`;
    return new NextRequest(`${ORIGIN}${path}`, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  }

  /** An active buyer with a signed-in user and one package. */
  async function buyerWithUser() {
    const n = ++seq;
    const id = (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
         agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by)
       VALUES ($1, 'Sam Example', $2, '07700900000', $3, 'ACTIVE', $4, 85, 'shared', 5, 'national', now(), 'x') RETURNING id`,
      [`Report Test ${n} Ltd`, `rep${n}@buyer.example.test`, industryId, `HLX-BYR-REP-${n}`])).id as number;
    const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, $2, 'Sam Example', 'x') RETURNING id, session_version`, [id, `user${n}@buyer.example.test`]);
    const { createBuyerSessionToken } = await import('./buyerSession');
    const cookie = createBuyerSessionToken({ id: u.id, buyerId: id, email: `user${n}@buyer.example.test`, sessionVersion: u.session_version });
    const pkg = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                            VALUES ($1, 425, 5, $2, now(), 'x') RETURNING id`, [id, `TIDE-REP-${n}`])).id as number;
    return { id, cookie, pkg, contact: `rep${n}@buyer.example.test`, userId: u.id as number };
  }
  /** A lead unlocked by this buyer with a credit, delivered `daysAgo` days ago. */
  async function unlockedLead(b: { id: number; pkg: number }, daysAgo = 0, delivered = true) {
    const lead = (await one(`INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, status)
                             VALUES ($1, 'Placeholder Homeowner', '{"email":"h@homeowner.example.test"}'::jsonb, 'ZZ99 9ZZ', 'Test', 'Test', 'QUALIFIED') RETURNING id`, [industryId])).id as number;
    const conf = (await one(`INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
                             VALUES ($1, $2, 'Test', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), 'x', 'n') RETURNING id`, [lead, b.id])).id;
    const alloc = (await one(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id, decided_at)
                              VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4, now()) RETURNING id`, [lead, b.id, b.pkg, conf])).id as number;
    if (delivered) {
      await q(`INSERT INTO deliveries (lead_allocation_id, delivered_at, status) VALUES ($1, now() - make_interval(days => $2), 'SENT')`, [alloc, daysAgo]);
    }
    return { lead, alloc };
  }
  async function report(cookie: string | undefined, body: Record<string, unknown>, origin?: string | null) {
    const { POST } = await import('../app/api/buyer/leads/report/route');
    const res = await POST(req('/api/buyer/leads/report', { body, cookie, origin }));
    return { status: res.status, body: await res.json() };
  }
  const good = (lead: number) => ({ reference: ref(lead), reason_code: 'INVALID_CONTACT', description: 'Called twice on Monday and the number does not exist.' });
  const claimFor = (alloc: number) => one(`SELECT r.* FROM replacement_requests r JOIN deliveries d ON d.id = r.delivery_id WHERE d.lead_allocation_id = $1`, [alloc]);

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    process.env.BUYER_SESSION_SECRET = 'test-buyer-secret-not-real';
    process.env.ADMIN_SESSION_SECRET = 'test-admin-secret-not-real';
    process.env.RESEND_API_KEY = 're_test_not_real';
    delete process.env.HOMEOWNER_EMAILS_ENABLED;
    delete process.env.BUYER_ONBOARDING_EMAILS_ENABLED;
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 5 });
    pool.on('error', () => {});
    holder.db = {
      sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
        return (await pool.query(text, values)).rows;
      },
      pool,
    };
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql')).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('spray_foam_removal','Spray Foam Removal',true) ON CONFLICT (slug) DO NOTHING`);
    industryId = (await one(`SELECT id FROM industries WHERE slug = 'spray_foam_removal'`)).id;
    await q(`INSERT INTO admin_users (email, password_hash, role) VALUES ('owner@halostrategic.com', 'x', 'owner') ON CONFLICT DO NOTHING`).catch(() => {});
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  });

  beforeEach(() => { holder.sent.length = 0; });

  it('buyer activity shows each buyer\'s users, last sign-in, credits, unlocks, open offers and open reports', async () => {
    const b = await buyerWithUser();
    await q(`UPDATE buyer_users SET last_sign_in_at = now() - interval '1 hour' WHERE buyer_id = $1`, [b.id]);
    await q(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by, disabled_at, disabled_by) VALUES ($1, $2, 'Old User', 'x', now(), 'x')`, [b.id, `old${seq}@buyer.example.test`]);
    await q(`UPDATE buyers SET dashboard_unlock_enabled = true WHERE id = $1`, [b.id]);
    const { lead, alloc } = await unlockedLead(b, 1);
    await q(`UPDATE lead_allocations SET accepted_by_buyer_user_id = $2 WHERE id = $1`, [alloc, b.userId]).catch(async () => {
      await q(`ALTER TABLE lead_allocations DISABLE TRIGGER USER`);
      await q(`UPDATE lead_allocations SET accepted_by_buyer_user_id = $2 WHERE id = $1`, [alloc, b.userId]);
      await q(`ALTER TABLE lead_allocations ENABLE TRIGGER USER`);
    });
    expect((await report(b.cookie, good(lead))).status).toBe(201);
    const { GET } = await import('../app/api/admin/buyer-activity/route');
    const res = await GET(req('/api/admin/buyer-activity', { method: 'GET' }));
    expect(res.status).toBe(200);
    const row = (await res.json()).buyers.find((x: { id: number }) => x.id === b.id);
    expect(row).toMatchObject({ status: 'ACTIVE', dashboard_offers_on: true, credits_remaining: 4, unlocks_30d: 1, open_offers: 0, open_reports: 1 });
    expect(row.last_unlock_at).toBeTruthy();
    expect(row.users).toHaveLength(2);
    expect(row.users.find((u: { email: string }) => u.email.startsWith('old')).disabled_at).toBeTruthy();
    expect(row.users.find((u: { email: string }) => u.email.startsWith('user')).last_sign_in_at).toBeTruthy();
    // Read only: nothing changed by looking.
    expect((await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [b.pkg])).credits_remaining).toBe(4);
  });

  it('lead emails link to the dashboard only when someone at the buyer can sign in', async () => {
    const { leadUnlockedEmail, leadOfferEmail } = await import('./emailTemplates');
    const { dashboardUrlForAllocation, dashboardUrlFor } = await import('./buyerDashboardLink');
    const b = await buyerWithUser();
    const { alloc } = await unlockedLead(b, 1);
    const url = await dashboardUrlForAllocation(holder.db as never, alloc);
    expect(url).toMatch(/\/account$/);
    expect(await dashboardUrlFor(holder.db as never, b.id)).toBe(url);
    const base = { leadReference: 'HLX-LEAD-000001', industryLabel: 'Spray Foam Removal', homeownerName: 'Placeholder', phone: '', email: '', postcode: 'ZZ99 9ZZ', propertyType: 'Test', serviceRequirement: 'Test' };
    const withLink = leadUnlockedEmail({ ...base, dashboardUrl: url });
    expect(withLink.text).toContain(url!);
    expect(withLink.html).toContain(url!);
    const offer = leadOfferEmail({ leadReference: 'HLX-LEAD-000001', industryLabel: 'Spray Foam Removal', postcode: 'ZZ99 9ZZ', propertyType: 'Test',
      serviceRequirement: 'Test', currency: 'GBP', price: null, packageCovered: true, paymentReference: null, dashboardUrl: url });
    expect(offer.text).toContain(url!);
    // Everyone at the buyer disabled: no link.
    await q(`UPDATE buyer_users SET disabled_at = now(), disabled_by = 'x' WHERE buyer_id = $1`, [b.id]);
    expect(await dashboardUrlForAllocation(holder.db as never, alloc)).toBeNull();
    const without = leadUnlockedEmail({ ...base, dashboardUrl: null });
    expect(without.text).not.toContain('dashboard');
    expect(without.html).not.toContain('your dashboard');
  });
});
