import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

// Daily problem alert and weekly backups (Fabien approved, 6 Dec 2026). Real, local, throwaway
// Postgres (skipped unless TEST_PG_ADMIN_URL is set; refuses non-local hosts). Netlify Blobs and
// Resend are replaced by in-memory recorders, so nothing leaves this machine.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');

const holder = vi.hoisted(() => ({
  db: null as unknown, role: 'owner', sent: [] as Array<{ to: string; subject: string; text: string }>,
  blobs: new Map<string, string>(), failSet: false,
}));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
vi.mock('@netlify/blobs', () => ({
  getStore: () => ({
    set: async (k: string, v: string) => { if (holder.failSet) throw new Error('blob store unavailable'); holder.blobs.set(k, v); },
    get: async (k: string) => holder.blobs.get(k) ?? null,
    delete: async (k: string) => { holder.blobs.delete(k); },
  }),
}));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: async (m: { to: string; subject: string; text: string }) => { holder.sent.push(m); return { data: { id: 'test' }, error: null }; } };
  },
}));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'owner@halostrategic.com', role: holder.role } })),
  requireOwner: vi.fn(async () => holder.role === 'owner'
    ? { session: { adminId: 1, email: 'owner@halostrategic.com', role: 'owner' } }
    : { response: NextResponse.json({ error: 'Owner role required.' }, { status: 403 }) }),
}));

describe.skipIf(!adminUrl)('daily problem alert and weekly backups (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_ops`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];
  let buyerId: number;

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    process.env.RESEND_API_KEY = 're_test_not_real';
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
    await q(`INSERT INTO admin_users (email, password_hash, role) VALUES ('owner@halostrategic.com', 'secret-hash-not-real', 'owner')`);
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('spray_foam_removal','Spray Foam Removal',true) ON CONFLICT (slug) DO NOTHING`);
    const ind = (await one(`SELECT id FROM industries WHERE slug = 'spray_foam_removal'`)).id;
    buyerId = (await one(`INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
                            onboarding_call_completed_at, onboarding_call_conducted_by)
                          VALUES ('Ops Test Ltd', 'Sam', 'ops@buyer.example.test', '07700900000', $1, 'ACTIVE', 'HLX-BYR-OPS-1', now(), 'x') RETURNING id`, [ind])).id;
    await q(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, 'user@buyer.example.test', 'Sam', 'x')`, [buyerId]);
    const u = (await one(`SELECT id FROM buyer_users LIMIT 1`)).id;
    await q(`INSERT INTO buyer_login_tokens (buyer_user_id, token_hash, expires_at) VALUES ($1, repeat('a', 64), now() + interval '10 minutes')`, [u]);
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) { await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`); await admin.end(); }
  });

  beforeEach(() => { holder.sent.length = 0; holder.role = 'owner'; holder.failSet = false; });

  describe('weekly backup', () => {
    it('saves every table, without sign-in link hashes or admin password hashes, and logs it', async () => {
      const { runBackup } = await import('./dbBackup');
      const r = await runBackup(holder.db as never);
      expect(r.ok).toBe(true);
      const file = JSON.parse(holder.blobs.get(r.key!)!);
      expect(file.format).toBe('halo-lead-exchange-backup');
      expect(Object.keys(file.tables)).toEqual(expect.arrayContaining(['buyers', 'leads', 'lead_allocations', 'buyer_packages', 'audit_log', 'admin_users']));
      expect(file.tables.buyer_login_tokens).toBeUndefined();
      expect(file.tables.admin_users[0].email).toBe('owner@halostrategic.com');
      expect(JSON.stringify(file)).not.toContain('secret-hash-not-real');
      expect(file.tables.buyers.find((b: { id: number }) => b.id === buyerId).company_name).toBe('Ops Test Ltd');
      const log = await one(`SELECT status, blob_key, bytes, table_counts FROM db_backups ORDER BY id DESC LIMIT 1`);
      expect(log).toMatchObject({ status: 'OK', blob_key: r.key });
      expect(log.table_counts.buyers).toBeGreaterThan(0);
    });

    it('keeps only the newest 8 files, and records a failure without throwing', async () => {
      const { runBackup, BACKUPS_KEPT } = await import('./dbBackup');
      for (let i = 0; i < 10; i++) { await runBackup(holder.db as never); await new Promise((res) => setTimeout(res, 5)); }
      expect(holder.blobs.size).toBe(BACKUPS_KEPT);
      const newest = (await q(`SELECT blob_key FROM db_backups WHERE status = 'OK' ORDER BY created_at DESC, id DESC LIMIT ${BACKUPS_KEPT}`)).map((r: { blob_key: string }) => r.blob_key);
      expect([...holder.blobs.keys()].sort()).toEqual([...newest].sort());
      holder.failSet = true;
      const failed = await runBackup(holder.db as never);
      expect(failed).toMatchObject({ ok: false, error: 'blob store unavailable' });
      expect((await one(`SELECT status, error_message FROM db_backups ORDER BY id DESC LIMIT 1`))).toEqual({ status: 'FAILED', error_message: 'blob store unavailable' });
    });

    it('admin backups: owner only; download only a recorded backup', async () => {
      const route = await import('../app/api/admin/backups/route');
      const dl = await import('../app/api/admin/backups/download/route');
      holder.role = 'reviewer';
      expect((await route.GET(new NextRequest('http://localhost/api/admin/backups'))).status).toBe(403);
      expect((await dl.GET(new NextRequest('http://localhost/api/admin/backups/download?key=x'))).status).toBe(403);
      holder.role = 'owner';
      const run = await route.POST(new NextRequest('http://localhost/api/admin/backups', { method: 'POST' }));
      expect(run.status).toBe(200);
      const key = (await run.json()).key as string;
      expect((await dl.GET(new NextRequest('http://localhost/api/admin/backups/download?key=../../etc/passwd'))).status).toBe(404);
      const got = await dl.GET(new NextRequest(`http://localhost/api/admin/backups/download?key=${encodeURIComponent(key)}`));
      expect(got.status).toBe(200);
      expect(got.headers.get('content-disposition')).toContain(key);
      expect(JSON.parse(await got.text()).format).toBe('halo-lead-exchange-backup');
      const list = await (await route.GET(new NextRequest('http://localhost/api/admin/backups'))).json();
      expect(list.backups[0].blob_key).toBe(key);
    });
  });

  describe('daily problem alert', () => {
    it('sends nothing on a quiet day, and runs only once a day', async () => {
      const { runDailyDigest } = await import('./opsDigest');
      await q(`INSERT INTO db_backups (status, blob_key, bytes) VALUES ('OK', 'recent', 1)`); // latest backup is fine
      expect(await runDailyDigest(holder.db as never, '2026-12-07')).toEqual({ ran: true, issues: 0, emailed: false });
      expect(await runDailyDigest(holder.db as never, '2026-12-07')).toEqual({ ran: false, issues: 0, emailed: false });
      expect(holder.sent).toHaveLength(0);
    });

    it('emails the admin mailbox once, listing failed emails, waiting payments and a failed backup', async () => {
      const { runDailyDigest } = await import('./opsDigest');
      await q(`INSERT INTO transactional_emails (buyer_id, email_type, recipient, status) VALUES ($1, 'APPLICATION_RECEIVED', 'ops@buyer.example.test', 'FAILED')`, [buyerId]);
      await q(`INSERT INTO buyer_onboarding_emails (buyer_id, email_type, period_key, recipient, status) VALUES ($1, 'BUYER_LIVE', 'once', 'ops@buyer.example.test', 'FAILED')`, [buyerId]);
      await q(`INSERT INTO db_backups (status, error_message) VALUES ('FAILED', 'blob store unavailable')`);
      const r = await runDailyDigest(holder.db as never, '2026-12-08');
      expect(r).toMatchObject({ ran: true, emailed: true });
      expect(holder.sent).toHaveLength(1);
      const m = holder.sent[0];
      expect(m.to).toBe('owner@halostrategic.com');
      expect(m.subject).toMatch(/^\[Internal\] Lead Exchange: \d+ things? to check$/);
      expect(m.text).toContain('Application emails');
      expect(m.text).toContain('Onboarding emails');
      expect(m.text).toContain('the latest weekly backup failed');
      // It only reads: the failed emails are untouched, nothing retried.
      expect((await one(`SELECT status FROM transactional_emails WHERE buyer_id = $1`, [buyerId])).status).toBe('FAILED');
      expect(await runDailyDigest(holder.db as never, '2026-12-08')).toMatchObject({ ran: false });
      expect(holder.sent).toHaveLength(1);
    });
  });

  it('the documented rollback removes both tables cleanly', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DROP TABLE ops_digest_runs; DROP TABLE db_backups;');
      expect((await client.query(`SELECT to_regclass('db_backups') AS t`)).rows[0].t).toBeNull();
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
