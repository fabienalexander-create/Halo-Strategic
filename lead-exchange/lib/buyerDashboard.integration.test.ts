import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { NextRequest } from 'next/server';
import { decideReplacementRequest, recordPackageRefund, recordReplacementRequest, resolveReplacementRequest } from './creditsLedger';

// Buyer dashboard stage 2: read-only credit balance, unlocked leads and transaction history
// (prepared 2026-12-03). Real, local, throwaway Postgres (skipped unless TEST_PG_ADMIN_URL is set;
// refuses non-local hosts). Ledger data is created through the real triggers and ledger
// functions, then read back through the real buyer routes. Placeholder people only.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const MIGRATION = '20261203120000_buyer_transactions_view.sql';
const rollbackSql = () =>
  readFileSync(join(__dirname, '..', 'docs', 'BUYER_DASHBOARD_READONLY_ROLLBACK.md'), 'utf8')
    .split('<!-- rollback-sql:start -->')[1].split('<!-- rollback-sql:end -->')[0].replace(/```sql|```/g, '');
const ADMIN = 'owner@halostrategic.com';

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));

// Every buyer data route. A new /api/buyer route must be added here (and so to the cross-buyer
// and no-store tests) or the "route list" test fails.
const READ_ROUTES = ['/api/buyer/me', '/api/buyer/balance', '/api/buyer/leads', '/api/buyer/transactions', '/api/buyer/offers'] as const;
// Actions, covered by their own tests (stage 1 sign-in; stage 3 offers in buyerOffers.integration.test.ts;
// stage 4 problem reports, including another buyer's lead, in buyerProblemReports.integration.test.ts).
const NON_DATA_ROUTES = ['/api/buyer/sign-in/request', '/api/buyer/sign-in/verify', '/api/buyer/sign-out', '/api/buyer/offers/[id]/unlock', '/api/buyer/offers/[id]/decline', '/api/buyer/leads/report'];

describe.skipIf(!adminUrl)('buyer dashboard stage 2, read-only (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_buyerdash`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let industryId: number, buyerA: number, buyerB: number;
  const cookies: Record<string, string> = {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let snapshot: Record<string, any[]>;
  let seq = 0;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];
  const uniq = (p: string) => `${p}-${++seq}`;
  const ids: Record<string, number> = {};

  async function newLead(tag: string) {
    return (await one(
      `INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, status)
       VALUES ($1, $2, $3::jsonb, $4, 'Detached house', 'Remove spray foam from loft', 'NEW') RETURNING id`,
      [industryId, `Homeowner ${tag}`, JSON.stringify({ mobile: `+44770090${String(1000 + seq++).slice(-4)}`, email: `${tag.toLowerCase()}@homeowner.example.test` }), `ZZ${10 + ++seq} ${String(seq % 10)}AB`])).id as number;
  }
  async function confirm(leadId: number, buyer: number) {
    return (await one(
      `INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
       VALUES ($1, $2, 'Test Buyer Ltd', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), $3, 'n') RETURNING id`, [leadId, buyer, ADMIN])).id as number;
  }
  async function packageAllocation(tag: string, buyer: number, packageId: number) {
    const leadId = await newLead(tag);
    const conf = await confirm(leadId, buyer);
    const id = (await one(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id)
                           VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4) RETURNING id`, [leadId, buyer, packageId, conf])).id as number;
    return { id, leadId, conf };
  }
  const deliver = async (allocationId: number) =>
    (await one(`INSERT INTO deliveries (lead_allocation_id, delivered_at, status) VALUES ($1, now(), 'SENT') RETURNING id`, [allocationId])).id as number;
  async function newPackage(buyer: number, leads: number, paid: number) {
    return (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                       VALUES ($1, $2, $3, $4, now(), $5) RETURNING id`, [buyer, paid, leads, uniq('TIDE-PKG'), ADMIN])).id as number;
  }
  async function paidLead(tag: string, buyer: number, price: number, paymentStatus: 'PAID' | 'PENDING', delivered: boolean) {
    const leadId = await newLead(tag);
    const conf = await confirm(leadId, buyer);
    const id = (await one(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, agreed_price, homeowner_confirmation_id)
                           VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4) RETURNING id`, [leadId, buyer, price, conf])).id as number;
    if (paymentStatus === 'PAID') {
      await q(`INSERT INTO payments (lead_allocation_id, expected_amount, status, verified_by, verified_at, transaction_reference, amount_received)
               VALUES ($1, $2, 'PAID', $3, now(), $4, $2)`, [id, price, ADMIN, uniq('TIDE-PAY')]);
    } else {
      await q(`INSERT INTO payments (lead_allocation_id, expected_amount, status) VALUES ($1, $2, 'PENDING')`, [id, price]);
    }
    if (delivered) await deliver(id);
    return { id, leadId };
  }

  async function call(path: string, cookie?: string) {
    const mod = await import(`../app${path}/route`);
    const res = await mod.GET(new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie: `halo_buyer_session=${cookie}` } : {} }));
    return { status: res.status as number, cache: res.headers.get('cache-control'), body: await res.json(), text: '' };
  }
  const asText = async (path: string, cookie: string) => JSON.stringify((await call(path, cookie)).body);
  const homeownerStrings = async (leadId: number) => {
    const l = await one(`SELECT homeowner_name, homeowner_contact->>'mobile' AS m, homeowner_contact->>'email' AS e, postcode FROM leads WHERE id = $1`, [leadId]);
    return [l.homeowner_name, l.m, l.e, l.postcode] as string[];
  };
  const moneyTables = async () => ({
    buyer_packages: await q(`SELECT * FROM buyer_packages ORDER BY id`),
    lead_allocations: await q(`SELECT * FROM lead_allocations ORDER BY id`),
    deliveries: await q(`SELECT * FROM deliveries ORDER BY id`),
    payments: await q(`SELECT * FROM payments ORDER BY id`),
    replacement_requests: await q(`SELECT * FROM replacement_requests ORDER BY id`),
    package_refunds: await q(`SELECT * FROM package_refunds ORDER BY id`),
  });

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    process.env.BUYER_SESSION_SECRET = 'test-buyer-secret-not-real';
    process.env.ADMIN_SESSION_SECRET = 'test-admin-secret-not-real';
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 6 });
    pool.on('error', () => {}); // idle clients are terminated when the test database is dropped
    holder.db = {
      sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
        return (await pool.query(text, values)).rows;
      },
    };
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql') && n < MIGRATION).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('spray_foam_removal','Spray Foam Removal',true) ON CONFLICT (slug) DO NOTHING`);
    industryId = (await one(`SELECT id FROM industries WHERE slug = 'spray_foam_removal'`)).id;
    const mkBuyer = async (name: string, ref: string) => (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
         agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by)
       VALUES ($1, 'Test', 'contact@example.test', '07700900000', $2, 'ACTIVE', $3, 80, 'shared', 10, 'national', now(), 'x') RETURNING id`,
      [name, industryId, ref])).id as number;
    buyerA = await mkBuyer('Alpha Roofing Ltd', 'HLX-BYR-TEST-DA');
    buyerB = await mkBuyer('Bravo Solar Ltd', 'HLX-BYR-TEST-DB');

    // Buyer A: a normal package with two delivered leads (one later restored), one allocated but
    // not yet released; a pre-ledger package fully used before recording; a package partly refunded;
    // a pay-per-lead lead paid and delivered; one awaiting payment; one whose homeowner withdrew.
    ids.pkgA1 = await newPackage(buyerA, 5, 425);
    const a1 = await packageAllocation('Aone', buyerA, ids.pkgA1); await deliver(a1.id); ids.leadA1 = a1.leadId;
    const a2 = await packageAllocation('Atwo', buyerA, ids.pkgA1); const a2d = await deliver(a2.id); ids.leadA2 = a2.leadId;
    const { id: rr } = await recordReplacementRequest(pool, ADMIN, { leadAllocationId: a2.id, reasonCode: 'INVALID_CONTACT', reason: 'Number dead', reportedAt: new Date().toISOString() });
    await decideReplacementRequest(pool, ADMIN, rr, 'APPROVED');
    await resolveReplacementRequest(pool, ADMIN, rr, { resolution: 'CREDIT_RESTORED' });
    void a2d;
    const a3 = await packageAllocation('Aundelivered', buyerA, ids.pkgA1); ids.leadAundelivered = a3.leadId;
    ids.pkgA2 = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at,
                              recorded_as_pre_ledger, opening_leads_used, pre_ledger_note)
                            VALUES ($1, 200, 2, $2, '2026-11-07T12:00:00Z', $3, '2026-11-07T13:30:00Z', true, 2, 'Test pre-ledger package') RETURNING id`,
      [buyerA, uniq('TIDE-PRE'), ADMIN])).id;
    ids.pkgA3 = await newPackage(buyerA, 4, 340);
    await recordPackageRefund(pool, ADMIN, { buyerPackageId: ids.pkgA3, credits: 1, reason: 'BUYER_STOPPED', transactionReference: uniq('TIDE-RF'), refundedAt: new Date().toISOString() });
    ids.leadApaid = (await paidLead('Apaid', buyerA, 85, 'PAID', true)).leadId;
    ids.leadApending = (await paidLead('Apending', buyerA, 85, 'PENDING', false)).leadId;
    const w = await packageAllocation('Awithdrawn', buyerA, ids.pkgA3); await deliver(w.id); ids.leadAwithdrawn = w.leadId;
    await q(`UPDATE homeowner_confirmations SET withdrawn_at = now(), withdrawn_recorded_by = $2, withdrawal_notes = 'Homeowner asked us to stop' WHERE id = $1`, [w.conf, ADMIN]);

    // Buyer B: its own package and a delivered lead.
    ids.pkgB1 = await newPackage(buyerB, 3, 255);
    const b1 = await packageAllocation('Bone', buyerB, ids.pkgB1); await deliver(b1.id); ids.leadB1 = b1.leadId;
    ids.leadBpaid = (await paidLead('Bpaid', buyerB, 90, 'PAID', true)).leadId;

    snapshot = await moneyTables();
    await pool.query(readFileSync(join(migrationsDir, MIGRATION), 'utf8'));
    // Later migrations too, so the routes run against the schema they will meet in production.
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql') && n > MIGRATION).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }

    const { createBuyerSessionToken } = await import('./buyerSession');
    for (const [key, buyer, email] of [['A', buyerA, 'alice@example.test'], ['B', buyerB, 'bob@example.test']] as const) {
      const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, $2, 'Test User', $3) RETURNING id, session_version`, [buyer, email, ADMIN]);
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

  it('the migration is additive: every ledger row is unchanged', async () => {
    // Compared on the columns that existed before (later migrations add columns of their own).
    const now = await moneyTables();
    for (const [table, rows] of Object.entries(snapshot)) {
      const keys = rows.length ? Object.keys(rows[0]) : [];
      const projected = (now as Record<string, Record<string, unknown>[]>)[table].map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
      expect({ table, rows: projected }).toEqual({ table, rows });
    }
  });

  describe('transaction history reconciles with the ledger', () => {
    it('for every package of every buyer, the history credits add up to package_balances.credits_remaining', async () => {
      const rows = await q(`
        SELECT pb.buyer_package_id, pb.credits_remaining, coalesce(sum(t.credits), 0)::int AS history_sum
          FROM package_balances pb LEFT JOIN buyer_transactions t ON t.buyer_package_id = pb.buyer_package_id
         GROUP BY pb.buyer_package_id, pb.credits_remaining`);
      expect(rows.length).toBe(4);
      for (const r of rows) expect({ pkg: r.buyer_package_id, sum: r.history_sum }).toEqual({ pkg: r.buyer_package_id, sum: r.credits_remaining });
    });

    it('records each event once, with the right kind and amount', async () => {
      const t = (await call('/api/buyer/transactions', cookies.A)).body.transactions as Array<Record<string, unknown>>;
      const count = (k: string) => t.filter((x) => x.kind === k).length;
      expect(count('PACKAGE_PURCHASED')).toBe(3);
      expect(count('CREDITS_USED_BEFORE_RECORDING')).toBe(1);
      expect(count('CREDIT_SPENT')).toBe(4); // 3 on package A1 (incl. the unreleased one) + 1 on A3
      expect(count('CREDIT_RESTORED')).toBe(1);
      expect(count('CREDITS_REFUNDED')).toBe(1);
      expect(count('LEAD_PAYMENT')).toBe(1); // the pending payment is not a transaction
      expect(t.find((x) => x.kind === 'LEAD_PAYMENT')!.amount).toBe(85);
      expect(t.find((x) => x.kind === 'CREDITS_REFUNDED')).toMatchObject({ credits: -1, amount: 85 });
      expect(t.find((x) => x.kind === 'CREDITS_USED_BEFORE_RECORDING')).toMatchObject({ credits: -2 });
      const times = t.map((x) => Date.parse(x.at as string));
      expect([...times].sort((a, b) => b - a)).toEqual(times); // newest first
    });
  });

  describe('credit balance', () => {
    it('matches package_balances exactly for each buyer, and only counts usable credits in the totals', async () => {
      for (const [key, buyer] of [['A', buyerA], ['B', buyerB]] as const) {
        const b = (await call('/api/buyer/balance', cookies[key])).body;
        const expected = await q(`SELECT buyer_package_id AS id, credits_remaining, balance_status AS status FROM package_balances WHERE buyer_id = $1 ORDER BY buyer_package_id`, [buyer]);
        const got = b.packages.map((p: { id: number; credits_remaining: number; status: string }) => ({ id: p.id, credits_remaining: p.credits_remaining, status: p.status }))
          .sort((x: { id: number }, y: { id: number }) => x.id - y.id);
        expect(got).toEqual(expected);
        const usable = expected.filter((p: { status: string }) => p.status === 'ACTIVE').reduce((s: number, p: { credits_remaining: number }) => s + p.credits_remaining, 0);
        expect(b.totals.verified_enquiry_credits).toBe(usable);
      }
      const a = (await call('/api/buyer/balance', cookies.A)).body;
      expect(a.totals.verified_enquiry_credits).toBe(3 + 2); // A1: 5-3+1 = 3; A2: 0; A3: 4-1-1 = 2
      expect(a.packages.find((p: { id: number }) => p.id === ids.pkgA2)).toMatchObject({ credits_remaining: 0, expires_at: null, recorded_before_dashboard: true, status: 'USED_UP' });
    });
  });

  describe('unlocked leads', () => {
    it('lists only leads released to this buyer, with full details', async () => {
      const leads = (await call('/api/buyer/leads', cookies.A)).body.leads as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const refs = leads.map((l) => l.reference);
      const ref = (id: number) => `HLX-LEAD-${String(id).padStart(6, '0')}`;
      expect(refs.sort()).toEqual([ids.leadA1, ids.leadA2, ids.leadApaid, ids.leadAwithdrawn].map(ref).sort());
      const one1 = leads.find((l) => l.reference === ref(ids.leadA1))!;
      const [name, phone, email, postcode] = await homeownerStrings(ids.leadA1);
      expect(one1.homeowner).toEqual({ name, phone, email, postcode });
      expect(one1).toMatchObject({ paid_with: 'credit', price: null, service: 'Spray Foam Removal' });
      expect(leads.find((l) => l.reference === ref(ids.leadApaid))).toMatchObject({ paid_with: 'payment', price: 85 });
      expect(leads.find((l) => l.reference === ref(ids.leadA2))!.problem_report).toMatchObject({ status: 'APPROVED', resolution: 'CREDIT_RESTORED' });
    });

    it('never shows details of a lead not yet released (unreleased credit lead, or awaiting payment)', async () => {
      const all = (await Promise.all(READ_ROUTES.map((r) => asText(r, cookies.A)))).join('\n');
      for (const leadId of [ids.leadAundelivered, ids.leadApending]) {
        for (const s of await homeownerStrings(leadId)) expect(all).not.toContain(s);
      }
    });

    it('blanks the details once the homeowner has withdrawn agreement', async () => {
      const leads = (await call('/api/buyer/leads', cookies.A)).body.leads as Array<Record<string, unknown>>;
      const w = leads.find((l) => l.reference === `HLX-LEAD-${String(ids.leadAwithdrawn).padStart(6, '0')}`)!;
      expect(w.homeowner).toBeNull();
      expect(w.agreement_withdrawn_at).toBeTruthy();
      const all = (await Promise.all(READ_ROUTES.map((r) => asText(r, cookies.A)))).join('\n');
      for (const s of await homeownerStrings(ids.leadAwithdrawn)) expect(all).not.toContain(s);
    });
  });

  describe('tenant isolation', () => {
    it("each buyer's responses contain nothing of the other buyer's", async () => {
      const aText = (await Promise.all(READ_ROUTES.map((r) => asText(r, cookies.A)))).join('\n');
      const bText = (await Promise.all(READ_ROUTES.map((r) => asText(r, cookies.B)))).join('\n');
      for (const leadId of [ids.leadB1, ids.leadBpaid]) {
        for (const s of await homeownerStrings(leadId)) expect(aText).not.toContain(s);
        expect(aText).not.toContain(`HLX-LEAD-${String(leadId).padStart(6, '0')}`);
      }
      for (const leadId of [ids.leadA1, ids.leadA2, ids.leadApaid]) {
        for (const s of await homeownerStrings(leadId)) expect(bText).not.toContain(s);
      }
      expect(aText).not.toContain('Bravo Solar');
      expect(bText).not.toContain('Alpha Roofing');
      const bPkgs = (await call('/api/buyer/balance', cookies.B)).body.packages.map((p: { id: number }) => p.id);
      expect(bPkgs).toEqual([ids.pkgB1]);
    });

    it('a validly signed cookie naming another buyer, a tampered cookie, or no cookie gets nothing from any route', async () => {
      const { createBuyerSessionToken } = await import('./buyerSession');
      const alice = await one(`SELECT id, email, session_version FROM buyer_users WHERE email = 'alice@example.test'`);
      const cross = createBuyerSessionToken({ id: alice.id, buyerId: buyerB, email: alice.email, sessionVersion: alice.session_version });
      const tampered = cookies.A.slice(0, -2) + (cookies.A.endsWith('AA') ? 'BB' : 'AA');
      for (const r of READ_ROUTES) {
        for (const c of [cross, tampered, undefined]) {
          const res = await call(r, c);
          expect(res.status).toBe(401);
          expect(JSON.stringify(res.body)).toBe('{"error":"Not signed in."}');
        }
      }
    });

    it('a suspended buyer sees nothing', async () => {
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [buyerB]);
      for (const r of READ_ROUTES) expect((await call(r, cookies.B)).status).toBe(401);
      await q(`UPDATE buyers SET application_status = 'ACTIVE' WHERE id = $1`, [buyerB]);
      // Sessions issued before the suspension stay dead (stage 1 fix 1): sign in afresh.
      const { createBuyerSessionToken } = await import('./buyerSession');
      const bob = await one(`SELECT id, email, session_version FROM buyer_users WHERE email = 'bob@example.test'`);
      expect((await call('/api/buyer/balance', cookies.B)).status).toBe(401);
      cookies.B = createBuyerSessionToken({ id: bob.id, buyerId: buyerB, email: bob.email, sessionVersion: bob.session_version });
      expect((await call('/api/buyer/balance', cookies.B)).status).toBe(200);
    });

    it('every buyer route is covered by these tests (a new route must be added to READ_ROUTES)', () => {
      const dir = join(__dirname, '..', 'app', 'api', 'buyer');
      const found: string[] = [];
      const walk = (d: string) => {
        for (const n of readdirSync(d)) {
          const p = join(d, n);
          if (statSync(p).isDirectory()) walk(p);
          else if (n === 'route.ts') found.push('/' + relative(join(__dirname, '..', 'app'), d).split('\\').join('/'));
        }
      };
      walk(dir);
      expect(found.sort()).toEqual([...READ_ROUTES, ...NON_DATA_ROUTES].sort());
    });
  });

  it('reading changes nothing, and every response forbids caching', async () => {
    const before = await moneyTables();
    for (const r of READ_ROUTES) {
      for (const c of [cookies.A, cookies.B, undefined]) expect((await call(r, c)).cache).toBe('no-store, private');
    }
    expect(await moneyTables()).toEqual(before);
  });

  it('the documented rollback removes the view and leaves the ledger intact', async () => {
    const before = await moneyTables();
    await pool.query(rollbackSql());
    expect((await one(`SELECT to_regclass('buyer_transactions') AS t`)).t).toBeNull();
    expect(await moneyTables()).toEqual(before);
    await pool.query(readFileSync(join(migrationsDir, MIGRATION), 'utf8'));
    expect((await one(`SELECT to_regclass('buyer_transactions') AS t`)).t).not.toBeNull();
  });
});
