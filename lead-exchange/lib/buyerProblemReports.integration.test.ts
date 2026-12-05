import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

// Buyer dashboard stage 4: problem reports (Fabien approved 2026-12-05). Real, local, throwaway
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

describe.skipIf(!adminUrl)('buyer dashboard stage 4: problem reports (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_reports`;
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

  it('a buyer reports a problem on their own unlocked lead: it joins the admin queue and the admin is told once', async () => {
    const b = await buyerWithUser();
    const { lead, alloc } = await unlockedLead(b, 1);
    const res = await report(b.cookie, good(lead));
    expect(res.status).toBe(201);
    const c = await claimFor(alloc);
    expect(c).toMatchObject({ status: 'PENDING_ADMIN_REVIEW', reason_code: 'INVALID_CONTACT', recorded_by: `buyer_user:${b.userId}`, requested_by_buyer_id: b.id, resolution: null });
    const audit = await one(`SELECT actor, action FROM audit_log WHERE entity_type = 'replacement_request' AND entity_id = $1`, [c.id]);
    expect(audit).toEqual({ actor: `buyer_user:${b.userId}`, action: 'REPLACEMENT_REQUESTED' });
    const adminMails = holder.sent.filter((m) => m.subject.startsWith('[Internal] Problem reported'));
    expect(adminMails).toHaveLength(1);
    expect(adminMails[0].text).toContain('Phone number or email is wrong');
    // No credit moved: still 4 of 5 left (one spent on the unlock), until Fabien decides.
    expect((await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [b.pkg])).credits_remaining).toBe(4);
    // The dashboard shows it as being reviewed.
    const { GET } = await import('../app/api/buyer/leads/route');
    const leads = await (await GET(req('/api/buyer/leads', { method: 'GET', cookie: b.cookie }))).json();
    const shown = leads.leads.find((l: { reference: string }) => l.reference === ref(lead));
    expect(shown.problem_report).toMatchObject({ status: 'PENDING_ADMIN_REVIEW', resolution: null });
    expect(new Date(shown.report_closes_at).getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses another buyer's lead, an undelivered lead, bad input, a cross-site request and no session, recording nothing", async () => {
    const a = await buyerWithUser();
    const other = await buyerWithUser();
    const { lead: theirs, alloc: theirAlloc } = await unlockedLead(other, 1);
    expect((await report(a.cookie, good(theirs))).status).toBe(404);
    expect(await claimFor(theirAlloc)).toBeUndefined();
    const { lead: notDelivered } = await unlockedLead(a, 0, false);
    expect((await report(a.cookie, good(notDelivered))).status).toBe(404);
    const { lead } = await unlockedLead(a, 1);
    expect((await report(a.cookie, { ...good(lead), reason_code: 'HOMEOWNER_NO_SHOW' })).status).toBe(400);
    expect((await report(a.cookie, { ...good(lead), reason_code: 'NONSENSE' })).status).toBe(400);
    expect((await report(a.cookie, { ...good(lead), description: 'bad' })).status).toBe(400);
    expect((await report(a.cookie, { ...good(lead), reference: 'HLX-LEAD-abc' })).status).toBe(404);
    expect((await report(a.cookie, good(lead), 'https://evil.example')).status).toBe(403);
    expect((await report(undefined, good(lead))).status).toBe(401);
    expect((await one(`SELECT count(*)::int AS n FROM replacement_requests WHERE requested_by_buyer_id = $1`, [a.id])).n).toBe(0);
    expect(holder.sent).toHaveLength(0);
  });

  it('closes reports 5 days after delivery and allows only one report per lead, even after a refusal', async () => {
    const b = await buyerWithUser();
    const { lead: old } = await unlockedLead(b, 6);
    const late = await report(b.cookie, good(old));
    expect(late.status).toBe(409);
    expect(late.body.error).toMatch(/5 days/);
    const { lead, alloc } = await unlockedLead(b, 4);
    expect((await report(b.cookie, good(lead))).status).toBe(201);
    expect((await report(b.cookie, good(lead))).status).toBe(409);
    const { POST: decide } = await import('../app/api/admin/replacement-requests/[id]/decision/route');
    const id = (await claimFor(alloc)).id;
    await decide(new NextRequest(`${ORIGIN}/x`, { method: 'POST', body: JSON.stringify({ decision: 'DENIED', notes: 'Number works' }) }), { params: { id: String(id) } });
    expect((await report(b.cookie, good(lead))).status).toBe(409);
  });

  it('tells the buyer the outcome once: a refusal, and a restored credit', async () => {
    const b = await buyerWithUser();
    const { POST: decide } = await import('../app/api/admin/replacement-requests/[id]/decision/route');
    const { POST: resolve } = await import('../app/api/admin/replacement-requests/[id]/resolve/route');
    const post = (body: unknown) => new NextRequest(`${ORIGIN}/x`, { method: 'POST', body: JSON.stringify(body) });

    const { lead: l1, alloc: a1 } = await unlockedLead(b, 1);
    await report(b.cookie, good(l1));
    holder.sent.length = 0;
    const c1 = (await claimFor(a1)).id;
    expect((await decide(post({ decision: 'DENIED' }), { params: { id: String(c1) } })).status).toBe(200);
    expect(holder.sent.map((m) => [m.to, m.subject])).toEqual([[b.contact, `Your report on ${ref(l1)}: not approved`]]);

    const { lead: l2, alloc: a2 } = await unlockedLead(b, 1);
    await report(b.cookie, good(l2));
    holder.sent.length = 0;
    const before = (await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [b.pkg])).credits_remaining;
    const c2 = (await claimFor(a2)).id;
    expect((await decide(post({ decision: 'APPROVED' }), { params: { id: String(c2) } })).status).toBe(200);
    expect(holder.sent).toHaveLength(0); // approved but not yet resolved: nothing to tell yet
    expect((await resolve(post({ resolution: 'CREDIT_RESTORED' }), { params: { id: String(c2) } })).status).toBe(200);
    expect((await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [b.pkg])).credits_remaining).toBe(before + 1);
    expect(holder.sent.map((m) => m.subject)).toEqual([`Your report on ${ref(l2)}: credit restored`]);
    // The decision routes never email twice for the same claim.
    const { notifyBuyerOfOutcome } = await import('./buyerProblemReports');
    expect(await notifyBuyerOfOutcome(holder.db as never, c2)).toEqual({ sent: false, reason: 'already sent' });
    // The dashboard shows the result.
    const { GET } = await import('../app/api/buyer/leads/route');
    const leads = await (await GET(req('/api/buyer/leads', { method: 'GET', cookie: b.cookie }))).json();
    expect(leads.leads.find((l: { reference: string }) => l.reference === ref(l2)).problem_report).toMatchObject({ status: 'APPROVED', resolution: 'CREDIT_RESTORED' });
  });

  it('a claim Fabien records himself in admin never triggers a buyer email', async () => {
    const b = await buyerWithUser();
    const { alloc } = await unlockedLead(b, 1);
    const { POST: record } = await import('../app/api/admin/replacement-requests/route');
    const res = await record(new NextRequest(`${ORIGIN}/x`, { method: 'POST', body: JSON.stringify({
      lead_allocation_id: alloc, reason_code: 'INVALID_CONTACT', reason: 'Buyer phoned in', reported_at: new Date().toISOString() }) }));
    expect(res.status).toBe(201);
    const id = (await res.json()).id;
    const { POST: decide } = await import('../app/api/admin/replacement-requests/[id]/decision/route');
    await decide(new NextRequest(`${ORIGIN}/x`, { method: 'POST', body: JSON.stringify({ decision: 'DENIED' }) }), { params: { id: String(id) } });
    expect(holder.sent).toHaveLength(0);
  });

  it('the documented rollback removes the new table cleanly', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DROP TABLE problem_report_emails;');
      expect((await client.query(`SELECT to_regclass('problem_report_emails') AS t`)).rows[0].t).toBeNull();
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
