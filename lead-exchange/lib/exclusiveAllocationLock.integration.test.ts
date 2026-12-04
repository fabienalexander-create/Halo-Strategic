import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

// Exclusive allocation lock (prepared 2026-12-03, NOT approved). A shared allocation must never be
// added while another buyer holds the lead exclusively, and two allocations for the same lead must
// never both slip through at the same moment. Real, local, throwaway Postgres; the real allocate
// route; existing rows (including an already-conflicting pair) are left exactly as they were.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const MIGRATION = '20261203130000_exclusive_allocation_lock.sql';
const doc = readFileSync(join(__dirname, '..', 'docs', 'EXCLUSIVE_ALLOCATION_LOCK.md'), 'utf8');
const section = (name: string) => doc.split(`<!-- ${name}:start -->`)[1].split(`<!-- ${name}:end -->`)[0].replace(/```sql|```/g, '');

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
const sendLeadDeliveryEmailMock = vi.hoisted(() => vi.fn());
vi.mock('./leadDeliveryEmail', () => ({ sendLeadDeliveryEmail: sendLeadDeliveryEmailMock }));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'admin@halostrategic.com', role: 'owner' } })),
  requireOwner: vi.fn(async () => ({ session: { adminId: 1, email: 'admin@halostrategic.com', role: 'owner' } })),
}));

describe.skipIf(!adminUrl)('exclusive allocation lock (real Postgres, real allocate route)', () => {
  const dbName = `lx_test_${Date.now()}_exlock`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let industryId: number, exclusiveBuyer: number, exclusiveBuyer2: number, sharedA: number, sharedB: number;
  let conflictLead: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let snapshot: any[];
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];

  const newLead = async () => (await one(
    `INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, status)
     VALUES ($1, 'Test Homeowner', '{"mobile":"+447700900123","email":"homeowner@example.test"}'::jsonb, 'MK15 9AA', 'House', 'Removal', 'NEW')
     RETURNING id`, [industryId])).id as number;
  const confirm = async (leadId: number, buyerId: number) => (await one(
    `INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
     VALUES ($1, $2, 'n', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), 'x', 'n') RETURNING id`, [leadId, buyerId])).id as number;
  async function allocate(leadId: number, buyerId: number) {
    const { POST } = await import('../app/api/admin/leads/[id]/allocate/route');
    const res = await POST(
      new NextRequest(`https://example.com/api/admin/leads/${leadId}/allocate`, { method: 'POST', body: JSON.stringify({ buyer_id: buyerId, homeowner_confirmation_id: await confirm(leadId, buyerId) }) }),
      { params: { id: String(leadId) } });
    return { status: res.status, data: await res.json() };
  }
  const rawInsert = (leadId: number, buyerId: number, type: string, conf: number, status = 'PURCHASED', extra = '') =>
    `INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, agreed_price, homeowner_confirmation_id${extra ? ', reservation_expires_at' : ''})
     VALUES (${leadId}, ${buyerId}, '${type}', '${status}', 80, ${conf}${extra ? `, ${extra}` : ''})`;
  const liveTypes = async (leadId: number) =>
    (await q(`SELECT allocation_type FROM lead_allocations WHERE lead_id = $1 AND status IN ('OFFERED','ACCEPTED','PURCHASED') ORDER BY id`, [leadId])).map((r: { allocation_type: string }) => r.allocation_type);

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 12 });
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
    const buyer = async (name: string, arrangement: string, ref: string) => (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, agreed_price_per_lead,
         exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by, application_reference)
       VALUES ($1, $1, $2, '07700900000', $3, 'ACTIVE', 80, $4, 40, 'national', now(), 'x', $5) RETURNING id`,
      [name, `${ref.toLowerCase()}@example.test`, industryId, arrangement, ref])).id as number;
    exclusiveBuyer = await buyer('Exclusive One Ltd', 'exclusive', 'HLX-BYR-EXL-1');
    exclusiveBuyer2 = await buyer('Exclusive Two Ltd', 'exclusive', 'HLX-BYR-EXL-2');
    sharedA = await buyer('Shared A Ltd', 'shared', 'HLX-BYR-SHR-A');
    sharedB = await buyer('Shared B Ltd', 'shared', 'HLX-BYR-SHR-B');

    // A pair that already conflicts (possible before this fix): the migration must not touch it.
    conflictLead = await newLead();
    await q(rawInsert(conflictLead, exclusiveBuyer, 'EXCLUSIVE_WINDOW', await confirm(conflictLead, exclusiveBuyer)));
    await q(rawInsert(conflictLead, sharedA, 'SHARED', await confirm(conflictLead, sharedA)));
    snapshot = await q(`SELECT * FROM lead_allocations ORDER BY id`);

    await pool.query(readFileSync(join(migrationsDir, MIGRATION), 'utf8'));
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql') && n > MIGRATION).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  });

  beforeEach(() => {
    sendLeadDeliveryEmailMock.mockReset();
    sendLeadDeliveryEmailMock.mockResolvedValue({ sent: true, skipped: false, blocked: false });
  });

  describe('existing records', () => {
    it('the migration changes no existing row, including a pair that already conflicts', async () => {
      const now = await q(`SELECT * FROM lead_allocations ORDER BY id`);
      const keys = Object.keys(snapshot[0]);
      expect(now.map((r: Record<string, unknown>) => Object.fromEntries(keys.map((k) => [k, r[k]])))).toEqual(snapshot);
    });

    it('the read-only check in the doc finds that existing conflict', async () => {
      const rows = await q(section('find-conflicts-sql'));
      expect(rows.map((r: { lead_id: number }) => r.lead_id)).toEqual([conflictLead]);
    });

    it('existing conflicting rows can still be updated in ways that do not make anything newly live', async () => {
      const shared = await one(`SELECT id FROM lead_allocations WHERE lead_id = $1 AND allocation_type = 'SHARED'`, [conflictLead]);
      await q(`UPDATE lead_allocations SET notified_at = now() WHERE id = $1`, [shared.id]);
      await q(`UPDATE lead_allocations SET status = 'SUPERSEDED' WHERE id = $1`, [shared.id]); // ending it is allowed
      await expect(q(`UPDATE lead_allocations SET status = 'PURCHASED' WHERE id = $1`, [shared.id])).rejects.toThrow(/held exclusively/);
    });
  });

  describe('the rule', () => {
    it('allocate screen: exclusive first, then shared, is refused with nothing written', async () => {
      const lead = await newLead();
      expect((await allocate(lead, exclusiveBuyer)).status).toBe(200);
      const before = (await one(`SELECT count(*)::int AS n FROM lead_allocations`)).n;
      const paymentsBefore = (await one(`SELECT count(*)::int AS n FROM payments`)).n;
      const r = await allocate(lead, sharedA);
      expect(r.status).toBe(409);
      expect(r.data.error).toMatch(/holds this lead exclusively/);
      expect((await one(`SELECT count(*)::int AS n FROM lead_allocations`)).n).toBe(before);
      expect((await one(`SELECT count(*)::int AS n FROM payments`)).n).toBe(paymentsBefore);
      expect(await liveTypes(lead)).toEqual(['EXCLUSIVE_WINDOW']);
    });

    it('the database refuses it too, even when written directly', async () => {
      const lead = await newLead();
      await q(rawInsert(lead, exclusiveBuyer, 'EXCLUSIVE_WINDOW', await confirm(lead, exclusiveBuyer)));
      await expect(q(rawInsert(lead, sharedA, 'SHARED', await confirm(lead, sharedA)))).rejects.toThrow(/held exclusively/);
    });

    it('existing safeguards are unchanged: shared first then exclusive is refused; two shared are fine', async () => {
      const lead = await newLead();
      expect((await allocate(lead, sharedA)).status).toBe(200);
      expect((await allocate(lead, sharedB)).status).toBe(200);
      expect((await allocate(lead, exclusiveBuyer)).status).toBe(409);
      expect(await liveTypes(lead)).toEqual(['SHARED', 'SHARED']);
    });

    it('an exclusive allocation that is no longer live, or an expired exclusive offer, blocks nothing', async () => {
      for (const status of ['DECLINED', 'EXPIRED', 'SUPERSEDED']) {
        const lead = await newLead();
        await q(rawInsert(lead, exclusiveBuyer, 'EXCLUSIVE_WINDOW', await confirm(lead, exclusiveBuyer), status));
        expect((await allocate(lead, sharedA)).status).toBe(200);
      }
      const stale = await newLead();
      await q(rawInsert(stale, exclusiveBuyer, 'EXCLUSIVE_WINDOW', await confirm(stale, exclusiveBuyer), 'OFFERED', `now() - interval '1 minute'`));
      await expect(q(rawInsert(stale, sharedA, 'SHARED', await confirm(stale, sharedA)))).resolves.toBeDefined();
      const open = await newLead();
      await q(rawInsert(open, exclusiveBuyer, 'EXCLUSIVE_WINDOW', await confirm(open, exclusiveBuyer), 'OFFERED', `now() + interval '1 day'`));
      await expect(q(rawInsert(open, sharedA, 'SHARED', await confirm(open, sharedA)))).rejects.toThrow(/held exclusively/);
    });
  });

  describe('concurrent requests', () => {
    it('allocate screen, exclusive and shared at the same moment, 15 rounds: never both', async () => {
      for (let i = 0; i < 15; i++) {
        const lead = await newLead();
        const results = await Promise.all([allocate(lead, exclusiveBuyer), allocate(lead, sharedA)]);
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        const live = await liveTypes(lead);
        expect(live.length).toBe(1);
      }
    });

    it('direct database writes, exclusive and shared in separate transactions committing together, 15 rounds: never both', async () => {
      for (let i = 0; i < 15; i++) {
        const lead = await newLead();
        const ce = await confirm(lead, exclusiveBuyer);
        const cs = await confirm(lead, sharedA);
        const run = async (sql: string) => {
          const c = await pool.connect();
          try {
            await c.query('BEGIN');
            await c.query(sql);
            await new Promise((r) => setTimeout(r, 20));
            await c.query('COMMIT');
            return 'ok';
          } catch {
            await c.query('ROLLBACK').catch(() => undefined);
            return 'refused';
          } finally {
            c.release();
          }
        };
        const results = await Promise.all([run(rawInsert(lead, exclusiveBuyer, 'EXCLUSIVE_WINDOW', ce)), run(rawInsert(lead, sharedA, 'SHARED', cs))]);
        expect(results.filter((r) => r === 'ok')).toHaveLength(1);
        expect((await liveTypes(lead)).length).toBe(1);
      }
    });

    it('two exclusive buyers at the same moment: exactly one', async () => {
      for (let i = 0; i < 10; i++) {
        const lead = await newLead();
        const results = await Promise.all([allocate(lead, exclusiveBuyer), allocate(lead, exclusiveBuyer2)]);
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(await liveTypes(lead)).toEqual(['EXCLUSIVE_WINDOW']);
      }
    });

    it('two shared buyers at the same moment: both succeed (sharing still works)', async () => {
      const lead = await newLead();
      const results = await Promise.all([allocate(lead, sharedA), allocate(lead, sharedB)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
    });
  });

  it('the documented rollback removes the trigger and leaves every row as it was', async () => {
    const before = await q(`SELECT * FROM lead_allocations ORDER BY id`);
    await pool.query(section('rollback-sql'));
    expect((await one(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'trg_lead_allocations_a_exclusive_lock'`)).n).toBe(0);
    expect(await q(`SELECT * FROM lead_allocations ORDER BY id`)).toEqual(before);
  });
});
