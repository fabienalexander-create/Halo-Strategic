import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { recordPackageRefund } from './creditsLedger';

// Pre-ledger packages (prepared 2026-12-01). Real, local, throwaway Postgres (skipped unless
// TEST_PG_ADMIN_URL is set; refuses non-local hosts): production schema before this migration,
// seeded data snapshotted, migration applied, then every rule, the verification script and the
// rollback. Placeholder people and references only: the repo is public.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const MIGRATION = '20261201120000_pre_ledger_packages.sql';
const docSql = (file: string) =>
  readFileSync(join(__dirname, '..', 'docs', file), 'utf8').split('<!-- rollback-sql:start -->')[1].split('<!-- rollback-sql:end -->')[0].replace(/```sql|```/g, '');

const holder = vi.hoisted(() => ({ db: null as unknown, role: 'owner' }));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'admin@halostrategic.com', role: holder.role } })),
  requireOwner: vi.fn(async () => ({ session: { adminId: 1, email: 'admin@halostrategic.com', role: holder.role } })),
}));

describe.skipIf(!adminUrl)('pre-ledger packages (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_preledger`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let industryId: number, buyerId: number, existingPackageId: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let snapshot: any[];
  let seq = 0;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];
  const ref = () => `TIDE-TEST-${Date.now()}-${++seq}`;

  async function recordViaRoute(body: Record<string, unknown>) {
    const { POST } = await import('../app/api/admin/buyer-packages/route');
    const res = await POST(new NextRequest('http://localhost/api/admin/buyer-packages', { method: 'POST', body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  }
  const base = () => ({ buyer_id: buyerId, amount_paid: 200, leads_included: 2, transaction_reference: ref(), paid_at: '2026-11-07T12:00:00Z' });
  const preLedger = (over: Record<string, unknown> = {}) => ({
    ...base(), recorded_as_pre_ledger: true, verified_at: '2026-11-07T13:30:00Z', opening_leads_used: 2,
    pre_ledger_note: 'Test: trial package paid 7 Nov; both included leads emailed 17 Nov', ...over,
  });
  async function allocateFromPackage(pkg: number) {
    const lead = (await one(`INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, status)
                             VALUES ($1, 'Test Homeowner', '{}'::jsonb, 'CM1 1AA', 'House', 'Removal', 'NEW') RETURNING id`, [industryId])).id;
    const conf = (await one(`INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
                             VALUES ($1, $2, 'Test Roofing Ltd', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), 'x', 'n') RETURNING id`, [lead, buyerId])).id;
    return q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id)
              VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4)`, [lead, buyerId, pkg, conf]);
  }

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 6 });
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
    buyerId = (await one(`INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status,
        agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at,
        onboarding_call_conducted_by, application_reference)
      VALUES ('Test Roofing Ltd', 'Test', 'buyer@example.test', '07700900000', $1, 'ACTIVE', 80, 'shared', 10, 'national', now(), 'x', 'HLX-BYR-TEST-PRE-1')
      RETURNING id`, [industryId])).id;
    // A package recorded the normal way before this migration (gets a 6-month expiry), part used.
    existingPackageId = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                                    VALUES ($1, 425, 5, 'TIDE-EXISTING', now(), 'x') RETURNING id`, [buyerId])).id;
    await allocateFromPackage(existingPackageId);
    snapshot = await q(`SELECT * FROM buyer_packages ORDER BY id`);
    await pool.query(readFileSync(join(migrationsDir, MIGRATION), 'utf8'));
  });

  afterAll(async () => {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

  beforeEach(() => { holder.role = 'owner'; });

  it('leaves existing packages unchanged and marks them as not pre-ledger', async () => {
    const after = await q(`SELECT * FROM buyer_packages WHERE id <= $1 ORDER BY id`, [snapshot.at(-1).id]);
    snapshot.forEach((row, i) => { for (const k of Object.keys(row)) expect(after[i][k], k).toEqual(row[k]); });
    expect(after[0].recorded_as_pre_ledger).toBe(false);
    expect(after[0].opening_leads_used).toBe(0);
  });

  it('records a pre-ledger package with no expiry and its leads already supplied counted', async () => {
    const res = await recordViaRoute(preLedger());
    expect(res.status).toBe(201);
    expect(res.body.expires_at).toBeNull();
    const pb = await one(`SELECT * FROM package_balances WHERE buyer_package_id = $1`, [res.body.id]);
    expect(pb.leads_used).toBe(2);
    expect(pb.credits_remaining).toBe(0);
    expect(pb.balance_status).toBe('USED_UP');
    expect(pb.expires_at).toBeNull();
    const audit = await one(`SELECT new_state FROM audit_log WHERE entity_type = 'buyer_package' AND entity_id = $1`, [res.body.id]);
    expect(audit.new_state.recorded_as_pre_ledger).toBe(true);
    expect(audit.new_state.opening_leads_used).toBe(2);
  });

  it('lets remaining pre-ledger credits be used and refunded at the package price, never as expired', async () => {
    const res = await recordViaRoute(preLedger({ amount_paid: 425, leads_included: 5, opening_leads_used: 1 }));
    const id = res.body.id;
    await allocateFromPackage(id);
    expect((await one(`SELECT leads_used FROM buyer_packages WHERE id = $1`, [id])).leads_used).toBe(2);
    await recordPackageRefund(pool, 'admin@halostrategic.com', { buyerPackageId: id, credits: 1, reason: 'BUYER_STOPPED', transactionReference: ref(), refundedAt: new Date().toISOString() });
    expect((await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [id])).credits_remaining).toBe(2);
    await expect(recordPackageRefund(pool, 'admin@halostrategic.com', { buyerPackageId: id, credits: 1, reason: 'CREDITS_EXPIRED', transactionReference: ref(), refundedAt: new Date().toISOString() }))
      .rejects.toThrow();
  });

  it('refuses a pre-ledger package verified on or after the ledger went live, through the route and the database', async () => {
    expect((await recordViaRoute(preLedger({ verified_at: '2026-11-26T07:00:00Z' }))).status).toBe(400);
    await expect(q(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at, recorded_as_pre_ledger, pre_ledger_note)
                    VALUES ($1, 200, 2, $2, now(), 'x', now(), true, 'n')`, [buyerId, ref()])).rejects.toThrow(/before the credits ledger went live/);
  });

  it('refuses it without a note, with more leads supplied than included, or from a reviewer', async () => {
    expect((await recordViaRoute(preLedger({ pre_ledger_note: ' ' }))).status).toBe(400);
    expect((await recordViaRoute(preLedger({ opening_leads_used: 3 }))).status).toBe(400);
    holder.role = 'reviewer';
    expect((await recordViaRoute(preLedger())).status).toBe(403);
  });

  it('applies the cutoff exactly: 06:45:59 UTC on 26 November is allowed, 06:46:00 is refused', async () => {
    const before = await recordViaRoute(preLedger({ verified_at: '2026-11-26T06:45:59Z' }));
    expect(before.status).toBe(201);
    expect(before.body.expires_at).toBeNull();
    const at = await recordViaRoute(preLedger({ verified_at: '2026-11-26T06:46:00Z' }));
    expect(at.status).toBe(400);
    // The database enforces the same boundary whatever the route does.
    const ok = await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at, recorded_as_pre_ledger, pre_ledger_note)
                          VALUES ($1, 200, 2, $2, now(), 'x', '2026-11-26 06:45:59.999+00', true, 'n') RETURNING expires_at`, [buyerId, ref()]);
    expect(ok.expires_at).toBeNull();
    await expect(q(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at, recorded_as_pre_ledger, pre_ledger_note)
                    VALUES ($1, 200, 2, $2, now(), 'x', '2026-11-26 06:46:00+00', true, 'n')`, [buyerId, ref()])).rejects.toThrow(/before the credits ledger went live/);
  });

  it('refuses a duplicate submission with the same Tide reference, creating only one package', async () => {
    const body = preLedger({ transaction_reference: 'TIDE-TEST-DUPLICATE-1' });
    const first = await recordViaRoute(body);
    expect(first.status).toBe(201);
    const again = await recordViaRoute(body);
    expect(again.status).toBe(409);
    const both = await Promise.all([recordViaRoute(preLedger({ transaction_reference: 'TIDE-TEST-DUPLICATE-2' })), recordViaRoute(preLedger({ transaction_reference: 'TIDE-TEST-DUPLICATE-2' }))]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await one(`SELECT count(*)::int AS n FROM buyer_packages WHERE transaction_reference IN ('TIDE-TEST-DUPLICATE-1', 'TIDE-TEST-DUPLICATE-2')`)).n).toBe(2);
  });

  it('refuses negative or fractional counts of leads already supplied, through the route and the database', async () => {
    expect((await recordViaRoute(preLedger({ opening_leads_used: -1 }))).status).toBe(400);
    expect((await recordViaRoute(preLedger({ opening_leads_used: 1.5 }))).status).toBe(400);
    await expect(q(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at, recorded_as_pre_ledger, opening_leads_used, pre_ledger_note)
                    VALUES ($1, 200, 2, $2, now(), 'x', '2026-11-07', true, -1, 'n')`, [buyerId, ref()])).rejects.toThrow(/violates check constraint/);
    await expect(q(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, verified_at, recorded_as_pre_ledger, opening_leads_used, pre_ledger_note)
                    VALUES ($1, 200, 2, $2, now(), 'x', '2026-11-07', true, 3, 'n')`, [buyerId, ref()])).rejects.toThrow(/violates check constraint/);
  });

  it('keeps new packages exactly as before: six-month expiry, nothing used, no pre-ledger fields', async () => {
    const res = await recordViaRoute({ ...base(), amount_paid: 425, leads_included: 5 });
    expect(res.status).toBe(201);
    const p = await one(`SELECT *, expires_at = verified_at + interval '6 months' AS six_months FROM buyer_packages WHERE id = $1`, [res.body.id]);
    expect(p.six_months).toBe(true);
    expect(p.leads_used).toBe(0);
    expect(p.recorded_as_pre_ledger).toBe(false);
    // Pre-ledger fields on a normal package are refused by the route, and ignored by the database.
    expect((await recordViaRoute({ ...base(), opening_leads_used: 2 })).status).toBe(400);
    const direct = await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by, opening_leads_used)
                              VALUES ($1, 425, 5, $2, now(), 'x', 0) RETURNING leads_used, expires_at`, [buyerId, ref()]);
    expect(direct.leads_used).toBe(0);
    expect(direct.expires_at).not.toBeNull();
  });

  it('accepts a £0 package (internal test) but still refuses a missing, negative or non-numeric amount', async () => {
    const zero = await recordViaRoute({ ...base(), amount_paid: 0, leads_included: 1 });
    expect(zero.status).toBe(201);
    for (const amount_paid of [undefined, -1, '10', null]) {
      const bad = await recordViaRoute({ ...base(), amount_paid });
      expect(bad.status).toBe(400);
    }
  });

  it('never lets how a package was recorded be changed afterwards', async () => {
    const { body } = await recordViaRoute(preLedger());
    await expect(q(`UPDATE buyer_packages SET recorded_as_pre_ledger = false WHERE id = $1`, [body.id])).rejects.toThrow(/cannot be changed/);
    await expect(q(`UPDATE buyer_packages SET pre_ledger_note = 'edited' WHERE id = $1`, [body.id])).rejects.toThrow(/cannot be changed/);
    await expect(q(`UPDATE buyer_packages SET expires_at = now() WHERE id = $1`, [body.id])).rejects.toThrow(/expiry is fixed/);
    await expect(q(`UPDATE buyer_packages SET leads_used = 0 WHERE id = $1`, [body.id])).rejects.toThrow(/maintained automatically/);
  });

  it('passes every check in the updated production verification script', async () => {
    const script = readFileSync(join(__dirname, '..', 'docs', 'production-verification-credits.sql'), 'utf8');
    const [q1, q2, q3] = script.split(/-- QUERY \d:[^\n]*\n/).slice(1);
    const rows = await q(q1);
    expect(rows.length).toBe(16);
    for (const r of rows) expect(`${r['#']} ${r.result} ${r.problems}`).toMatch(/PASS $/);
    expect((await q(q2)).some((r: { pre_ledger: boolean }) => r.pre_ledger)).toBe(true);
    await q(q3);
  });

  it('rolls back safely after real use and re-applies', async () => {
    const before = await q(`SELECT id, leads_used, expires_at FROM buyer_packages ORDER BY id`);
    await pool.query(docSql('PRE_LEDGER_PACKAGES_ROLLBACK.md'));
    expect(await q(`SELECT id, leads_used, expires_at FROM buyer_packages ORDER BY id`)).toEqual(before);
    expect((await one(`SELECT count(*)::int AS n FROM pre_ledger_packages_backup`)).n).toBeGreaterThan(0);
    // Old behaviour back: every new package gets an expiry.
    const p = await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                         VALUES ($1, 425, 5, $2, now(), 'x') RETURNING expires_at`, [buyerId, ref()]);
    expect(p.expires_at).not.toBeNull();
    await pool.query(readFileSync(join(migrationsDir, MIGRATION), 'utf8'));
    expect((await one(`SELECT count(*)::int AS n FROM buyer_packages WHERE recorded_as_pre_ledger`)).n).toBe(0);
  });
});
