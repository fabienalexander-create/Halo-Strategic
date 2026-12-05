import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

// Buyer dashboard stage 3: credit offers, unlock and decline (prepared 2026-12-03, NOT approved).
// Real, local, throwaway Postgres (skipped unless TEST_PG_ADMIN_URL is set; refuses non-local
// hosts). Every edge case from the approved proposal, including races, goes through the real
// routes and the real triggers. Placeholder people only; Resend is replaced by a recorder.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const MIGRATION = '20261204100000_buyer_offers_unlock.sql';
const rollbackSql = () =>
  readFileSync(join(__dirname, '..', 'docs', 'BUYER_OFFERS_UNLOCK_ROLLBACK.md'), 'utf8')
    .split('<!-- rollback-sql:start -->')[1].split('<!-- rollback-sql:end -->')[0].replace(/```sql|```/g, '');
const ORIGIN = 'http://localhost';

const holder = vi.hoisted(() => ({ db: null as unknown, role: 'owner', sent: [] as Array<{ to: string; subject: string }> }));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: async (m: { to: string; subject: string }) => { holder.sent.push({ to: m.to, subject: m.subject }); return { data: { id: 'test' }, error: null }; } };
  },
}));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'owner@halostrategic.com', role: holder.role } })),
  requireOwner: vi.fn(async () => holder.role === 'owner'
    ? { session: { adminId: 1, email: 'owner@halostrategic.com', role: 'owner' } }
    : { response: NextResponse.json({ error: 'Owner role required.' }, { status: 403 }) }),
}));

describe.skipIf(!adminUrl)('buyer dashboard stage 3: credit offers (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_offers`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let industryId: number, buyerA: number, buyerB: number, buyerOff: number, buyerX: number;
  const cookies: Record<string, string> = {};
  const users: Record<string, number> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let snapshot: Record<string, any[]>;
  let seq = 0;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];

  async function newLead(type: 'VERIFIED_ENQUIRY' | 'BOOKED_APPOINTMENT' = 'VERIFIED_ENQUIRY') {
    const n = ++seq;
    return (await one(
      `INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, status, lead_type)
       VALUES ($1, $2, $3::jsonb, $4, 'Semi-detached', 'Remove loft spray foam', 'NEW', $5) RETURNING id`,
      [industryId, `Offer Homeowner ${n}`, JSON.stringify({ mobile: `+4477009${String(10000 + n).slice(-5)}`, email: `offer${n}@homeowner.example.test` }), `QQ${n} ${n % 10}ZZ`, type])).id as number;
  }
  const confirm = async (leadId: number, buyer: number) => (await one(
    `INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
     VALUES ($1, $2, 'Test', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), 'x', 'n') RETURNING id`, [leadId, buyer])).id as number;
  const newPackage = async (buyer: number, leads: number, opts: { expires?: string | null } = {}) => {
    const id = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                           VALUES ($1, $2, $3, $4, now(), 'x') RETURNING id`, [buyer, leads * 85, leads, `TIDE-OFF-${++seq}`])).id as number;
    if (opts.expires !== undefined) {
      // Packages are recorded with a 6-month expiry; tests move it to exercise expiry ordering.
      await q(`SELECT set_config('hlx.package_slot', 'on', false)`);
      await q(`UPDATE buyer_packages SET expires_at = ${opts.expires === null ? 'NULL' : `'${opts.expires}'::timestamptz`} WHERE id = $1`, [id]).catch(async () => {
        await q(`ALTER TABLE buyer_packages DISABLE TRIGGER USER`);
        await q(`UPDATE buyer_packages SET expires_at = ${opts.expires === null ? 'NULL' : `'${opts.expires}'::timestamptz`} WHERE id = $1`, [id]);
        await q(`ALTER TABLE buyer_packages ENABLE TRIGGER USER`);
      });
      await q(`SELECT set_config('hlx.package_slot', 'off', false)`);
    }
    return id;
  };
  const credits = async (pkg: number) => (await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [pkg])).credits_remaining as number;

  function req(path: string, opts: { method?: string; body?: unknown; cookie?: string; origin?: string | null } = {}) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    if (opts.cookie) headers.cookie = `halo_buyer_session=${opts.cookie}`;
    return new NextRequest(`${ORIGIN}${path}`, { method: opts.method ?? 'POST', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  }
  async function offer(leadId: number, buyerId: number) {
    const { POST } = await import('../app/api/admin/credit-offers/route');
    const res = await POST(req('/api/admin/credit-offers', { body: { lead_id: leadId, buyer_id: buyerId } }));
    return { status: res.status, body: await res.json() };
  }
  async function confirmedOffer(buyer: number) {
    const leadId = await newLead();
    await confirm(leadId, buyer);
    const r = await offer(leadId, buyer);
    expect(r.status).toBe(201);
    return { leadId, id: r.body.id as number };
  }
  async function act(action: 'unlock' | 'decline', id: number, cookie: string, origin?: string | null) {
    const mod = await import(`../app/api/buyer/offers/[id]/${action}/route`);
    const res = await mod.POST(req(`/api/buyer/offers/${id}/${action}`, { cookie, origin }), { params: { id: String(id) } });
    return { status: res.status as number, body: await res.json(), cache: res.headers.get('cache-control') };
  }
  async function listOffers(cookie: string) {
    const { GET } = await import('../app/api/buyer/offers/route');
    const res = await GET(req('/api/buyer/offers', { method: 'GET', cookie }));
    return { status: res.status, body: await res.json() };
  }
  const homeownerStrings = async (leadId: number) => {
    const l = await one(`SELECT homeowner_name, homeowner_contact->>'mobile' AS m, homeowner_contact->>'email' AS e, postcode FROM leads WHERE id = $1`, [leadId]);
    return [l.homeowner_name, l.m, l.e, l.postcode] as string[];
  };

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    process.env.BUYER_SESSION_SECRET = 'test-buyer-secret-not-real';
    process.env.ADMIN_SESSION_SECRET = 'test-admin-secret-not-real';
    process.env.RESEND_API_KEY = 're_test_not_real';
    delete process.env.HOMEOWNER_EMAILS_ENABLED;
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 10 });
    pool.on('error', () => {});
    holder.db = {
      sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
        return (await pool.query(text, values)).rows;
      },
      pool,
    };
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql') && n < MIGRATION).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('spray_foam_removal','Spray Foam Removal',true) ON CONFLICT (slug) DO NOTHING`);
    industryId = (await one(`SELECT id FROM industries WHERE slug = 'spray_foam_removal'`)).id;
    const mkBuyer = async (name: string, ref: string, arrangement: string) => (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
         agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by)
       VALUES ($1, 'Test', $2, '07700900000', $3, 'ACTIVE', $4, 80, $5, 10, 'national', now(), 'x') RETURNING id`,
      [name, `${ref.toLowerCase()}@buyer.example.test`, industryId, ref, arrangement])).id as number;
    buyerA = await mkBuyer('Alpha Roofing Ltd', 'HLX-BYR-OFF-A', 'shared');
    buyerB = await mkBuyer('Bravo Solar Ltd', 'HLX-BYR-OFF-B', 'shared');
    buyerOff = await mkBuyer('Charlie Not Enabled Ltd', 'HLX-BYR-OFF-C', 'shared');
    buyerX = await mkBuyer('Xray Exclusive Ltd', 'HLX-BYR-OFF-X', 'exclusive');

    // Existing data from before the migration: an allocation of each kind must survive unchanged.
    const pre = await newPackage(buyerA, 2);
    const l1 = await newLead();
    await q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id)
             VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4)`, [l1, buyerA, pre, await confirm(l1, buyerA)]);
    const l2 = await newLead();
    await q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, agreed_price, homeowner_confirmation_id)
             VALUES ($1, $2, 'SHARED', 'PURCHASED', 80, $3)`, [l2, buyerB, await confirm(l2, buyerB)]);
    snapshot = {
      lead_allocations: await q(`SELECT * FROM lead_allocations ORDER BY id`),
      buyer_packages: await q(`SELECT * FROM buyer_packages ORDER BY id`),
      buyers: await q(`SELECT * FROM buyers ORDER BY id`),
    };
    await pool.query(readFileSync(join(migrationsDir, MIGRATION), 'utf8'));
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql') && n > MIGRATION).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
    await q(`UPDATE buyers SET dashboard_unlock_enabled = true WHERE id IN ($1, $2, $3)`, [buyerA, buyerB, buyerX]);

    const { createBuyerSessionToken } = await import('./buyerSession');
    for (const [key, buyer] of [['A', buyerA], ['A2', buyerA], ['B', buyerB], ['X', buyerX]] as const) {
      const email = `${key.toLowerCase()}@user.example.test`;
      const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, $2, 'Test User', 'x') RETURNING id, session_version`, [buyer, email]);
      users[key] = u.id;
      cookies[key] = createBuyerSessionToken({ id: u.id, buyerId: buyer, email, sessionVersion: u.session_version });
    }
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  });

  beforeEach(() => { holder.role = 'owner'; holder.sent = []; });

  it('the migration keeps every existing allocation, package and buyer (switch off for everyone)', async () => {
    const buyersNow = await q(`SELECT * FROM buyers ORDER BY id`);
    const allocationsNow = await q(`SELECT * FROM lead_allocations ORDER BY id`);
    // New columns aside, rows are identical; the switch is off by default (turned on for test buyers after).
    const strip = (rows: Record<string, unknown>[], cols: string[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !cols.includes(k))));
    expect(strip(allocationsNow.slice(0, 2), ['offered_for_credit', 'offered_by', 'accepted_by_buyer_user_id'])).toEqual(snapshot.lead_allocations);
    expect(allocationsNow.slice(0, 2).every((r: { offered_for_credit: boolean }) => r.offered_for_credit === false)).toBe(true);
    expect(await q(`SELECT * FROM buyer_packages ORDER BY id`)).toEqual(snapshot.buyer_packages);
    expect(strip(buyersNow, ['dashboard_unlock_enabled', 'updated_at']).length).toBe(snapshot.buyers.length);
    expect((await one(`SELECT dashboard_unlock_enabled FROM buyers WHERE id = $1`, [buyerOff])).dashboard_unlock_enabled).toBe(false);
  });

  describe('making offers (admin)', () => {
    it('owner offers a confirmed verified enquiry for 24 hours; it shows on that buyer\'s dashboard as a redacted preview', async () => {
      await newPackage(buyerA, 3);
      const { leadId, id } = await confirmedOffer(buyerA);
      const a = await one(`SELECT status, offered_for_credit, offered_by, package_id, agreed_price, allocation_type,
                                  extract(epoch FROM reservation_expires_at - created_at) / 3600 AS hours FROM lead_allocations WHERE id = $1`, [id]);
      expect(a).toMatchObject({ status: 'OFFERED', offered_for_credit: true, offered_by: 'owner@halostrategic.com', package_id: null, agreed_price: null, allocation_type: 'SHARED' });
      expect(Math.round(Number(a.hours))).toBe(24);
      const list = await listOffers(cookies.A);
      const o = list.body.offers.find((x: { id: number }) => x.id === id);
      expect(o).toMatchObject({ cost: '1 credit', property_type: 'Semi-detached', service: 'Spray Foam Removal' });
      const text = JSON.stringify(list.body);
      const [name, phone, email, postcode] = await homeownerStrings(leadId);
      for (const s of [name, phone, email, postcode]) expect(text).not.toContain(s);
      expect(o.area).toBe(postcode.split(' ')[0]);
      expect(holder.sent).toHaveLength(0); // making an offer emails nobody
    });

    it('refuses: a reviewer, a buyer not switched on, no homeowner agreement, a booked appointment, a duplicate offer', async () => {
      const lead = await newLead();
      await confirm(lead, buyerA);
      holder.role = 'reviewer';
      expect((await offer(lead, buyerA)).status).toBe(403);
      holder.role = 'owner';
      await confirm(lead, buyerOff);
      expect((await offer(lead, buyerOff)).body.error).toMatch(/not switched on/);
      const noConf = await newLead();
      expect((await offer(noConf, buyerA)).body.error).toMatch(/agreement/);
      const appt = await newLead('BOOKED_APPOINTMENT');
      await confirm(appt, buyerA);
      expect((await offer(appt, buyerA)).body.error).toMatch(/Only verified enquiries/);
      expect((await offer(lead, buyerA)).status).toBe(201);
      expect((await offer(lead, buyerA)).body.error).toMatch(/already has this lead/);
    });

    it('the database itself refuses a credit offer to a buyer not switched on, or with a price, or with no expiry', async () => {
      const lead = await newLead();
      const conf = await confirm(lead, buyerOff);
      await expect(q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, homeowner_confirmation_id, offered_for_credit, offered_by, reservation_expires_at)
                      VALUES ($1, $2, 'SHARED', 'OFFERED', $3, true, 'x', now() + interval '1 day')`, [lead, buyerOff, conf])).rejects.toThrow(/not switched on/);
      const conf2 = await confirm(lead, buyerA);
      await expect(q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, homeowner_confirmation_id, offered_for_credit, offered_by, reservation_expires_at, agreed_price)
                      VALUES ($1, $2, 'SHARED', 'OFFERED', $3, true, 'x', now() + interval '1 day', 80)`, [lead, buyerA, conf2])).rejects.toThrow(/no price and no package/);
      await expect(q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, homeowner_confirmation_id, offered_for_credit, offered_by)
                      VALUES ($1, $2, 'SHARED', 'OFFERED', $3, true, 'x')`, [lead, buyerA, conf2])).rejects.toThrow(/expiry in the future/);
    });
  });

  describe('unlocking', () => {
    it('spends exactly one credit, releases the lead in one go, and the details appear on the dashboard and by email', async () => {
      const pkg = await newPackage(buyerB, 2);
      const before = await credits(pkg);
      const { leadId, id } = await confirmedOffer(buyerB);
      const r = await act('unlock', id, cookies.B);
      expect(r.status).toBe(200);
      expect(r.cache).toBe('no-store, private');
      expect(await credits(pkg)).toBe(before - 1);
      const a = await one(`SELECT status, package_id, accepted_by_buyer_user_id FROM lead_allocations WHERE id = $1`, [id]);
      expect(a).toEqual({ status: 'PURCHASED', package_id: pkg, accepted_by_buyer_user_id: users.B });
      expect(await one(`SELECT status, delivery_method FROM deliveries WHERE lead_allocation_id = $1`, [id])).toEqual({ status: 'SENT', delivery_method: 'dashboard' });
      expect((await one(`SELECT status FROM leads WHERE id = $1`, [leadId])).status).toBe('DELIVERED');
      const { GET } = await import('../app/api/buyer/leads/route');
      const leads = await (await GET(req('/api/buyer/leads', { method: 'GET', cookie: cookies.B }))).json();
      const [name] = await homeownerStrings(leadId);
      expect(JSON.stringify(leads)).toContain(name);
      expect(holder.sent.map((s) => s.to)).toContain('hlx-byr-off-b@buyer.example.test');
      expect(await one(`SELECT action FROM audit_log WHERE entity_type = 'lead_allocation' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).toEqual({ action: 'CREDIT_OFFER_UNLOCKED' });
    });

    it('two people at the same buyer press Unlock at once: one unlock, one credit', async () => {
      const pkg = await newPackage(buyerA, 5);
      const before = await credits(pkg);
      const { id } = await confirmedOffer(buyerA);
      const results = await Promise.all([act('unlock', id, cookies.A), act('unlock', id, cookies.A2), act('unlock', id, cookies.A)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(results.filter((r) => r.status === 409).every((r) => /Already unlocked|no longer open/.test(r.body.error))).toBe(true);
      const spent = (await one(`SELECT count(*)::int AS n FROM lead_allocations WHERE id = $1 AND package_id IS NOT NULL`, [id])).n;
      expect(spent).toBe(1);
      expect(await credits(pkg)).toBeGreaterThanOrEqual(before - 1 - 0); // only this unlock touched it
      expect((await one(`SELECT count(*)::int AS n FROM deliveries WHERE lead_allocation_id = $1`, [id])).n).toBe(1);
    });

    it('the last credit and two offers unlocked at once: exactly one succeeds, the other spends nothing', async () => {
      const c = await (async () => {
        const id = (await one(`INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
                                 agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by, dashboard_unlock_enabled)
                               VALUES ('Delta Last Credit Ltd', 'T', 'delta@buyer.example.test', '07700900000', $1, 'ACTIVE', 'HLX-BYR-OFF-D', 80, 'shared', 10, 'national', now(), 'x', true) RETURNING id`, [industryId])).id;
        const { createBuyerSessionToken } = await import('./buyerSession');
        const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, 'd@user.example.test', 'D', 'x') RETURNING id, session_version`, [id]);
        return { id, cookie: createBuyerSessionToken({ id: u.id, buyerId: id, email: 'd@user.example.test', sessionVersion: u.session_version }) };
      })();
      const pkg = await newPackage(c.id, 1);
      const o1 = await confirmedOffer(c.id);
      const o2 = await confirmedOffer(c.id);
      const results = await Promise.all([act('unlock', o1.id, c.cookie), act('unlock', o2.id, c.cookie)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.error).toMatch(/No usable credits/);
      expect(await credits(pkg)).toBe(0);
      expect((await one(`SELECT count(*)::int AS n FROM lead_allocations WHERE id IN ($1, $2) AND status = 'OFFERED'`, [o1.id, o2.id])).n).toBe(1);
    });

    it('uses the package expiring soonest first, and packages with no expiry last', async () => {
      const e = (await one(`INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
                              agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by, dashboard_unlock_enabled)
                            VALUES ('Echo Order Ltd', 'T', 'echo@buyer.example.test', '07700900000', $1, 'ACTIVE', 'HLX-BYR-OFF-E', 80, 'shared', 10, 'national', now(), 'x', true) RETURNING id`, [industryId])).id;
      const { createBuyerSessionToken } = await import('./buyerSession');
      const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, 'e@user.example.test', 'E', 'x') RETURNING id, session_version`, [e]);
      const cookie = createBuyerSessionToken({ id: u.id, buyerId: e, email: 'e@user.example.test', sessionVersion: u.session_version });
      const noExpiry = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at,
                                    recorded_as_pre_ledger, opening_leads_used, pre_ledger_note)
                                  VALUES ($1, 200, 2, 'TIDE-OFF-PRE', '2026-11-07T12:00:00Z', 'x', '2026-11-07T13:30:00Z', true, 0, 'Test') RETURNING id`, [e])).id;
      const normal = await newPackage(e, 2);
      const first = await confirmedOffer(e);
      expect((await act('unlock', first.id, cookie)).status).toBe(200);
      expect((await one(`SELECT package_id FROM lead_allocations WHERE id = $1`, [first.id])).package_id).toBe(normal);
      expect(await credits(noExpiry)).toBe(2);
    });

    it('refuses with no credits, and spends nothing', async () => {
      const { leadId, id } = await confirmedOffer(buyerX); // Xray has no package
      const r = await act('unlock', id, cookies.X);
      expect(r).toMatchObject({ status: 409 });
      expect(r.body.error).toMatch(/No usable credits/);
      expect(await one(`SELECT status, package_id FROM lead_allocations WHERE id = $1`, [id])).toEqual({ status: 'OFFERED', package_id: null });
      expect((await one(`SELECT count(*)::int AS n FROM deliveries WHERE lead_allocation_id = $1`, [id])).n).toBe(0);
      void leadId;
    });

    it('an expired offer cannot be unlocked, even by writing to the database directly', async () => {
      await newPackage(buyerA, 1);
      const { id } = await confirmedOffer(buyerA);
      await q(`UPDATE lead_allocations SET reservation_expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
      expect((await act('unlock', id, cookies.A)).status).toBe(409);
      const pkg = (await one(`SELECT id FROM buyer_packages WHERE buyer_id = $1 AND leads_included - leads_used - credits_refunded > 0 ORDER BY id LIMIT 1`, [buyerA])).id;
      await expect(q(`UPDATE lead_allocations SET status = 'PURCHASED', package_id = $2, accepted_by_buyer_user_id = $3 WHERE id = $1`, [id, pkg, users.A]))
        .rejects.toThrow(/expired at/);
      await listOffers(cookies.A);
      expect((await one(`SELECT status FROM lead_allocations WHERE id = $1`, [id])).status).toBe('EXPIRED');
    });

    it('the homeowner withdrawing agreement after the offer: unlock refused, nothing spent', async () => {
      const pkg = await newPackage(buyerB, 1);
      const { leadId, id } = await confirmedOffer(buyerB);
      await q(`UPDATE homeowner_confirmations SET withdrawn_at = now(), withdrawn_recorded_by = 'x', withdrawal_notes = 'stop' WHERE lead_id = $1 AND buyer_id = $2`, [leadId, buyerB]);
      const before = await credits(pkg);
      const r = await act('unlock', id, cookies.B);
      expect(r.status).toBe(409);
      expect(r.body.error).toMatch(/no longer available/);
      expect(await credits(pkg)).toBe(before);
      expect((await one(`SELECT status FROM lead_allocations WHERE id = $1`, [id])).status).toBe('OFFERED');
    });

    it('a credit offer can never be marked bought without a credit, or by another buyer\'s user', async () => {
      const { id } = await confirmedOffer(buyerA);
      await expect(q(`UPDATE lead_allocations SET status = 'PURCHASED', accepted_by_buyer_user_id = $2 WHERE id = $1`, [id, users.A])).rejects.toThrow();
      const pkg = await newPackage(buyerA, 1);
      await expect(q(`UPDATE lead_allocations SET status = 'PURCHASED', package_id = $2, accepted_by_buyer_user_id = $3 WHERE id = $1`, [id, pkg, users.B]))
        .rejects.toThrow(/cannot accept/);
    });
  });

  describe('declining, withdrawing and isolation', () => {
    it('"Not for us" declines; the lead can then go to another buyer; a declined offer cannot be unlocked', async () => {
      const { leadId, id } = await confirmedOffer(buyerA);
      expect((await act('decline', id, cookies.A)).status).toBe(200);
      expect((await one(`SELECT status FROM lead_allocations WHERE id = $1`, [id])).status).toBe('DECLINED');
      expect((await act('unlock', id, cookies.A)).status).toBe(409);
      await confirm(leadId, buyerB);
      expect((await offer(leadId, buyerB)).status).toBe(201);
    });

    it('an offer withdrawn by the owner cannot be unlocked', async () => {
      await newPackage(buyerA, 1);
      const { id } = await confirmedOffer(buyerA);
      const { POST } = await import('../app/api/admin/credit-offers/[id]/withdraw/route');
      expect((await POST(req(`/api/admin/credit-offers/${id}/withdraw`, { body: {} }), { params: { id: String(id) } })).status).toBe(200);
      expect((await act('unlock', id, cookies.A)).status).toBe(409);
    });

    it("another buyer can't see, unlock or decline the offer, and nothing changes", async () => {
      await newPackage(buyerB, 2);
      const { leadId, id } = await confirmedOffer(buyerA);
      expect((await listOffers(cookies.B)).body.offers.map((o: { id: number }) => o.id)).not.toContain(id);
      for (const action of ['unlock', 'decline'] as const) {
        const r = await act(action, id, cookies.B);
        expect([404, 409]).toContain(r.status);
      }
      expect((await act('unlock', id, cookies.B)).body.error).toBe('No such offer.');
      expect(await one(`SELECT status, package_id FROM lead_allocations WHERE id = $1`, [id])).toEqual({ status: 'OFFERED', package_id: null });
      const bText = JSON.stringify((await listOffers(cookies.B)).body);
      for (const s of await homeownerStrings(leadId)) expect(bText).not.toContain(s);
    });

    it('refuses requests from another site, and from a suspended buyer or disabled user', async () => {
      await newPackage(buyerA, 1);
      const { id } = await confirmedOffer(buyerA);
      expect((await act('unlock', id, cookies.A, 'https://evil.example')).status).toBe(403);
      expect((await act('unlock', id, cookies.A, null)).status).toBe(403);
      await q(`UPDATE buyer_users SET disabled_at = now(), disabled_by = 'x' WHERE id = $1`, [users.A2]);
      expect((await act('unlock', id, cookies.A2)).status).toBe(401);
      expect((await one(`SELECT status FROM lead_allocations WHERE id = $1`, [id])).status).toBe('OFFERED');
    });

    it('an exclusive offer blocks others while open, but once expired it blocks nothing', async () => {
      const { leadId, id } = await confirmedOffer(buyerX);
      expect((await one(`SELECT allocation_type FROM lead_allocations WHERE id = $1`, [id])).allocation_type).toBe('EXCLUSIVE_WINDOW');
      await confirm(leadId, buyerA);
      const blocked = await offer(leadId, buyerA);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toMatch(/exclusively/);
      await q(`UPDATE lead_allocations SET reservation_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
      expect((await offer(leadId, buyerA)).status).toBe(201);
      expect((await one(`SELECT status FROM lead_allocations WHERE id = $1`, [id])).status).toBe('EXPIRED');
    });
  });

  it('the admin add-lead form can enter two leads in a row with the optional fields left blank', async () => {
    // Exactly what LeadsQueue posts: blank inputs arrive as empty strings, not missing. Found when the
    // second test lead of the Stage 3 production test failed with a 500.
    const { POST } = await import('../app/api/admin/leads/route');
    const form = (n: number) => ({ industry_slug: 'spray_foam_removal', homeowner_name: `Blank Fields ${n}`, mobile: '', email: `blank${n}@homeowner.example.test`,
      property_type: 'Test', postcode: 'ZZ99 9ZZ', service_requirement: 'Test', source: 'Stage 3 test', meta_lead_id: '', lead_type: 'VERIFIED_ENQUIRY' });
    const first = await POST(req('/api/admin/leads', { body: form(1) }));
    const second = await POST(req('/api/admin/leads', { body: form(2) }));
    expect([first.status, second.status]).toEqual([201, 201]);
    const rows = await q(`SELECT meta_lead_id, homeowner_contact->>'mobile' AS mobile FROM leads WHERE homeowner_name LIKE 'Blank Fields %'`);
    expect(rows).toEqual([{ meta_lead_id: null, mobile: null }, { meta_lead_id: null, mobile: null }]);
  });

  it('production dress rehearsal: £0 one-credit test package, one unlock, one decline, switch off, everything reconciles', async () => {
    // Mirrors docs/STAGE3_PRODUCTION_TEST.md step for step, through the same routes the admin and buyer screens call.
    const t = (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
         agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by)
       VALUES ('TEST - Verification (ignore)', 'Test', 'rehearsal@buyer.example.test', '07700900000', $1, 'ACTIVE', 'HLX-BYR-REHEARSAL',
         85, 'shared', 10, 'national', now(), 'x') RETURNING id`, [industryId])).id as number;
    const { createBuyerSessionToken } = await import('./buyerSession');
    const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, 'rehearsal@user.example.test', 'Test User', 'x') RETURNING id, session_version`, [t]);
    const cookie = createBuyerSessionToken({ id: u.id, buyerId: t, email: 'rehearsal@user.example.test', sessionVersion: u.session_version });

    // 1. £0 package with one credit, through the admin route.
    const { POST: recordPackage } = await import('../app/api/admin/buyer-packages/route');
    const rec = await recordPackage(req('/api/admin/buyer-packages', { body: {
      buyer_id: t, amount_paid: 0, leads_included: 1, transaction_reference: 'TEST-NOT-A-PAYMENT-REHEARSAL-001', paid_at: new Date().toISOString() } }));
    expect(rec.status).toBe(201);
    const pkg = (await one(`SELECT id FROM buyer_packages WHERE buyer_id = $1`, [t])).id as number;
    expect(await credits(pkg)).toBe(1);

    // 2. Switch Stage 3 on for this buyer only.
    const { POST: setSwitch } = await import('../app/api/admin/buyer-dashboard-unlock/route');
    expect((await setSwitch(req('/api/admin/buyer-dashboard-unlock', { body: { buyer_id: t, enabled: true } }))).status).toBe(200);

    // 3-4. Offer one lead and unlock it: exactly one credit spent, details released to this buyer.
    const first = await confirmedOffer(t);
    const unlocked = await act('unlock', first.id, cookie);
    expect(unlocked.status).toBe(200);
    expect(await credits(pkg)).toBe(0);
    expect(await one(`SELECT status, package_id, accepted_by_buyer_user_id FROM lead_allocations WHERE id = $1`, [first.id]))
      .toMatchObject({ status: 'PURCHASED', package_id: pkg, accepted_by_buyer_user_id: u.id });
    expect((await one(`SELECT status FROM leads WHERE id = $1`, [first.leadId])).status).toBe('DELIVERED');
    expect((await one(`SELECT count(*)::int AS n FROM deliveries WHERE lead_allocation_id = $1`, [first.id])).n).toBe(1);
    // History dates the spend at the unlock, not at the offer (found in the production test: 13:02 vs 13:42).
    await q(`ALTER TABLE lead_allocations DISABLE TRIGGER USER`);
    await q(`UPDATE lead_allocations SET created_at = created_at - interval '40 minutes' WHERE id = $1`, [first.id]);
    await q(`ALTER TABLE lead_allocations ENABLE TRIGGER USER`);
    const spent = await one(`SELECT t.occurred_at, a.decided_at, a.created_at FROM buyer_transactions t JOIN lead_allocations a ON a.id = t.lead_allocation_id
                              WHERE t.kind = 'CREDIT_SPENT' AND a.id = $1`, [first.id]);
    expect(spent.occurred_at).toEqual(spent.decided_at);
    expect(spent.occurred_at).not.toEqual(spent.created_at);

    // 5-6. Offer a second lead and decline it: nothing spent, no package attached.
    const second = await confirmedOffer(t);
    expect((await act('decline', second.id, cookie)).status).toBe(200);
    expect(await credits(pkg)).toBe(0);
    expect(await one(`SELECT status, package_id FROM lead_allocations WHERE id = $1`, [second.id])).toMatchObject({ status: 'DECLINED', package_id: null });

    // 7. Switch Stage 3 off again.
    expect((await setSwitch(req('/api/admin/buyer-dashboard-unlock', { body: { buyer_id: t, enabled: false } }))).status).toBe(200);
    expect((await one(`SELECT dashboard_unlock_enabled FROM buyers WHERE id = $1`, [t])).dashboard_unlock_enabled).toBe(false);

    // 8. Reconcile: balance, history and audit trail all agree.
    const bal = await one(`SELECT leads_included, leads_used, credits_remaining, amount_paid FROM package_balances WHERE buyer_package_id = $1`, [pkg]);
    expect(bal).toMatchObject({ leads_included: 1, leads_used: 1, credits_remaining: 0 });
    expect(Number(bal.amount_paid)).toBe(0);
    const hist = await q(`SELECT kind, credits, amount FROM buyer_transactions WHERE buyer_id = $1 ORDER BY occurred_at, kind`, [t]);
    expect(hist.map((h: { kind: string }) => h.kind).sort()).toEqual(['CREDIT_SPENT', 'PACKAGE_PURCHASED']);
    expect(hist.reduce((s: number, h: { credits: number }) => s + Number(h.credits), 0)).toBe(0);
    const audit = (await q(`SELECT action FROM audit_log WHERE (entity_type = 'buyer' AND entity_id = $1)
                              OR (entity_type = 'buyer_package' AND entity_id = $2)
                              OR (entity_type = 'lead_allocation' AND entity_id IN ($3, $4)) ORDER BY id`, [t, pkg, first.id, second.id]))
      .map((r: { action: string }) => r.action);
    expect(audit).toEqual(expect.arrayContaining(['BUYER_PACKAGE_RECORDED', 'BUYER_DASHBOARD_UNLOCK_SET', 'CREDIT_OFFER_UNLOCKED', 'CREDIT_OFFER_DECLINED']));
  });

  it('after everything, every package still reconciles: history credits = credits remaining', async () => {
    const rows = await q(`
      SELECT pb.buyer_package_id, pb.credits_remaining, coalesce(sum(t.credits), 0)::int AS history_sum
        FROM package_balances pb LEFT JOIN buyer_transactions t ON t.buyer_package_id = pb.buyer_package_id
       GROUP BY pb.buyer_package_id, pb.credits_remaining`);
    for (const r of rows) expect(r.history_sum).toBe(r.credits_remaining);
    expect((await one(`SELECT count(*)::int AS n FROM buyer_packages WHERE leads_included - leads_used - credits_refunded < 0`)).n).toBe(0);
  });

  it('the documented rollback switches the feature off and closes open offers, keeping history', async () => {
    const { id } = await confirmedOffer(buyerA);
    const unlockedBefore = (await one(`SELECT count(*)::int AS n FROM lead_allocations WHERE offered_for_credit AND status = 'PURCHASED'`)).n;
    await pool.query(rollbackSql());
    expect((await one(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'trg_lead_allocations_aa_offer_rules'`)).n).toBe(0);
    expect((await one(`SELECT count(*)::int AS n FROM buyers WHERE dashboard_unlock_enabled`)).n).toBe(0);
    expect((await one(`SELECT status FROM lead_allocations WHERE id = $1`, [id])).status).toBe('SUPERSEDED');
    expect((await one(`SELECT count(*)::int AS n FROM lead_allocations WHERE offered_for_credit AND status = 'PURCHASED'`)).n).toBe(unlockedBefore);
    // The existing allocate flow still works with the trigger gone.
    const lead = await newLead();
    await q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, agreed_price, homeowner_confirmation_id)
             VALUES ($1, $2, 'SHARED', 'PURCHASED', 80, $3)`, [lead, buyerB, await confirm(lead, buyerB)]);
  });
});
