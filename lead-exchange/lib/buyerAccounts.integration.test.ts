import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

// Buyer dashboard stage 1: buyer accounts and sign-in (prepared 2026-12-03). Real, local,
// throwaway Postgres (skipped unless TEST_PG_ADMIN_URL is set; refuses non-local hosts): the
// production schema before this migration, seeded data snapshotted, the migration applied, then
// every sign-in and access rule through the real routes, then the documented rollback.
// Placeholder people only: the repo is public. No email is sent: Resend is replaced by a recorder.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const MIGRATION = '20261203100000_buyer_accounts.sql';
const STAGE1_MIGRATIONS = [MIGRATION, '20261203100100_buyer_accounts_end_sessions_on_suspension.sql'];
const rollbackSql = () =>
  readFileSync(join(__dirname, '..', 'docs', 'BUYER_ACCOUNTS_ROLLBACK.md'), 'utf8')
    .split('<!-- rollback-sql:start -->')[1].split('<!-- rollback-sql:end -->')[0].replace(/```sql|```/g, '');

const holder = vi.hoisted(() => ({
  db: null as unknown,
  role: 'owner',
  sent: [] as Array<{ to: string; subject: string; text: string }>,
  failSend: false,
}));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (m: { to: string; subject: string; text: string }) => {
        if (holder.failSend) return { data: null, error: { message: 'provider down' } };
        holder.sent.push({ to: m.to, subject: m.subject, text: m.text });
        return { data: { id: 'test-message' }, error: null };
      },
    };
  },
}));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'owner@halostrategic.com', role: holder.role } })),
  requireOwner: vi.fn(async () =>
    holder.role === 'owner'
      ? { session: { adminId: 1, email: 'owner@halostrategic.com', role: 'owner' } }
      : { response: NextResponse.json({ error: 'Owner role required.' }, { status: 403 }) }),
}));

const ORIGIN = 'http://localhost';

describe.skipIf(!adminUrl)('buyer accounts and sign-in (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_buyeraccounts`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let buyerA: number, buyerB: number, buyerPending: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let snapshot: Record<string, any[]>;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];

  function req(path: string, opts: { method?: string; body?: unknown; cookie?: string; origin?: string | null } = {}) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    if (opts.cookie) headers.cookie = `halo_buyer_session=${opts.cookie}`;
    return new NextRequest(`${ORIGIN}${path}`, {
      method: opts.method ?? 'POST', headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  }
  const json = async (res: Response) => ({ status: res.status, body: await res.json() });

  const addUser = async (buyer_id: number, email: string, full_name = 'Test Person') => {
    const { POST } = await import('../app/api/admin/buyer-users/route');
    return json(await POST(req('/api/admin/buyer-users', { body: { buyer_id, email, full_name } })));
  };
  const requestLink = async (email: string, origin?: string | null) => {
    const { POST } = await import('../app/api/buyer/sign-in/request/route');
    return json(await POST(req('/api/buyer/sign-in/request', { body: { email }, origin })));
  };
  const lastToken = () => {
    const m = holder.sent[holder.sent.length - 1].text.match(/token=([A-Za-z0-9_-]{43})/);
    return m![1];
  };
  const verify = async (token: string) => {
    const { POST } = await import('../app/api/buyer/sign-in/verify/route');
    const res = await POST(req('/api/buyer/sign-in/verify', { body: { token } }));
    const cookie = res.cookies.get('halo_buyer_session')?.value;
    return { status: res.status, body: await res.json(), cookie, setCookie: res.cookies.get('halo_buyer_session') };
  };
  const me = async (cookie?: string) => {
    const { GET } = await import('../app/api/buyer/me/route');
    return json(await GET(req('/api/buyer/me', { method: 'GET', cookie })));
  };
  const signInAs = async (email: string) => {
    await requestLink(email);
    return (await verify(lastToken())).cookie!;
  };

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    process.env.BUYER_SESSION_SECRET = 'test-buyer-secret-not-real';
    process.env.ADMIN_SESSION_SECRET = 'test-admin-secret-not-real';
    process.env.RESEND_API_KEY = 're_test_not_real';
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
    };
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql') && n < MIGRATION).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('roofing','Roofing',true) ON CONFLICT (slug) DO NOTHING`);
    const industryId = (await one(`SELECT id FROM industries WHERE slug = 'roofing'`)).id;
    const mkBuyer = async (name: string, status: string, ref: string) => (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
         agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type, onboarding_call_completed_at, onboarding_call_conducted_by)
       VALUES ($1, 'Test', 'contact@example.test', '07700900000', $2, $3, $4, 80, 'shared', 10, 'national', now(), 'x') RETURNING id`, [name, industryId, status, ref])).id;
    buyerA = await mkBuyer('Alpha Roofing Ltd', 'ACTIVE', 'HLX-BYR-TEST-A');
    buyerB = await mkBuyer('Bravo Solar Ltd', 'ACTIVE', 'HLX-BYR-TEST-B');
    buyerPending = await mkBuyer('Charlie Pending Ltd', 'PENDING_REVIEW', 'HLX-BYR-TEST-C');
    snapshot = {
      buyers: await q(`SELECT * FROM buyers ORDER BY id`),
      industries: await q(`SELECT * FROM industries ORDER BY id`),
      audit_log: await q(`SELECT * FROM audit_log ORDER BY id`),
    };
    for (const f of STAGE1_MIGRATIONS) await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  });

  beforeEach(async () => {
    holder.role = 'owner';
    holder.sent = [];
    holder.failSend = false;
    const { resetSignInRateLimitForTests, setSignInMinResponseMsForTests } = await import('./buyerRateLimit');
    resetSignInRateLimitForTests();
    setSignInMinResponseMsForTests(0); // the padding itself is tested on its own below
    // Each test starts outside the previous tests' 15-minute per-email window (the limit itself is
    // tested on its own below). Links keep their 15-minute lifetime relative to their creation.
    if ((await one(`SELECT to_regclass('buyer_login_tokens') AS t`)).t) {
      await q(`UPDATE buyer_login_tokens SET created_at = created_at - interval '30 minutes', expires_at = expires_at - interval '30 minutes'`);
    }
  });

  it('is additive: every existing row is unchanged by the migration', async () => {
    expect(await q(`SELECT * FROM buyers ORDER BY id`)).toEqual(snapshot.buyers);
    expect(await q(`SELECT * FROM industries ORDER BY id`)).toEqual(snapshot.industries);
    expect(await q(`SELECT * FROM audit_log ORDER BY id`)).toEqual(snapshot.audit_log);
  });

  describe('admin: adding and disabling buyer users', () => {
    it('owner adds a user; the email is normalised and the add is audited; nothing is emailed', async () => {
      const r = await addUser(buyerA, '  Alice@Example.TEST ', 'Alice Example');
      expect(r.status).toBe(201);
      expect(r.body.user.email).toBe('alice@example.test');
      expect(holder.sent).toHaveLength(0);
      expect(await one(`SELECT action FROM audit_log WHERE entity_type = 'buyer_user' AND entity_id = $1`, [r.body.user.id])).toEqual({ action: 'BUYER_USER_ADDED' });
    });

    it('a reviewer cannot add or disable users', async () => {
      holder.role = 'reviewer';
      expect((await addUser(buyerA, 'reviewer-try@example.test')).status).toBe(403);
      const { POST } = await import('../app/api/admin/buyer-users/[id]/disable/route');
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'alice@example.test'`)).id;
      expect((await POST(req(`/api/admin/buyer-users/${id}/disable`, { body: {} }), { params: { id: String(id) } })).status).toBe(403);
    });

    it('refuses a buyer that is not ACTIVE, a duplicate email, and bad input', async () => {
      expect((await addUser(buyerPending, 'pending@example.test')).status).toBe(409);
      expect((await addUser(buyerB, 'ALICE@example.test')).status).toBe(409); // already Alpha's
      expect((await addUser(buyerA, 'not-an-email')).status).toBe(400);
      expect((await addUser(buyerA, 'x@example.test', '  ')).status).toBe(400);
      expect((await addUser(999999, 'nobody@example.test')).status).toBe(404);
    });

    it('the database itself refuses an un-normalised email', async () => {
      await expect(q(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, 'Mixed@Example.test', 'X', 'x')`, [buyerA]))
        .rejects.toThrow(/violates check constraint/);
    });
  });

  describe('sign-in links', () => {
    beforeAll(async () => {
      await addUser(buyerB, 'bob@example.test', 'Bob Example');
    });

    it('gives the same response for a real user, an unknown email, a disabled user and a suspended buyer', async () => {
      await addUser(buyerA, 'dave@example.test', 'Dave Disabled');
      await q(`UPDATE buyer_users SET disabled_at = now(), disabled_by = 'x' WHERE email = 'dave@example.test'`);
      const real = await requestLink('alice@example.test');
      const unknown = await requestLink('nobody@example.test');
      const disabled = await requestLink('dave@example.test');
      expect(real.status).toBe(200);
      for (const r of [unknown, disabled]) expect(r).toEqual(real);
      expect(holder.sent.map((s) => s.to)).toEqual(['alice@example.test']);
    });

    it('stores only a hash of the link, never the link itself', async () => {
      await requestLink('alice@example.test');
      const token = lastToken();
      const rows = await q(`SELECT token_hash FROM buyer_login_tokens`);
      expect(rows.every((r: { token_hash: string }) => r.token_hash !== token && /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true);
      expect(holder.sent[0].text).toContain('https://halostrategic.com/leads-exchange/account/sign-in?token=');
    });

    it('a link works once, and the session it gives shows only that buyer', async () => {
      await requestLink('alice@example.test');
      const token = lastToken();
      const first = await verify(token);
      expect(first.status).toBe(200);
      expect(first.setCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/leads-exchange' });
      const again = await verify(token);
      expect(again.status).toBe(401);
      expect(again.cookie).toBeUndefined();
      const who = await me(first.cookie);
      expect(who).toEqual({ status: 200, body: { user: { email: 'alice@example.test', full_name: 'Alice Example' }, buyer: { company_name: 'Alpha Roofing Ltd', reference: 'HLX-BYR-TEST-A' } } });
      expect(await one(`SELECT last_sign_in_at IS NOT NULL AS signed FROM buyer_users WHERE email = 'alice@example.test'`)).toEqual({ signed: true });
    });

    it('two simultaneous uses of one link: exactly one signs in', async () => {
      await requestLink('bob@example.test');
      const token = lastToken();
      const results = await Promise.all([verify(token), verify(token), verify(token)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401, 401]);
    });

    it('refuses expired, tampered and made-up links', async () => {
      await requestLink('alice@example.test');
      const token = lastToken();
      await q(`UPDATE buyer_login_tokens SET created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' WHERE used_at IS NULL`);
      expect((await verify(token)).status).toBe(401);
      const tampered = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
      expect((await verify(tampered)).status).toBe(401);
      expect((await verify('not-a-token')).status).toBe(401);
    });

    it('the database refuses a link that lives longer than 15 minutes', async () => {
      const uid = (await one(`SELECT id FROM buyer_users WHERE email = 'alice@example.test'`)).id;
      await expect(q(`INSERT INTO buyer_login_tokens (buyer_user_id, token_hash, expires_at) VALUES ($1, repeat('a', 64), now() + interval '16 minutes')`, [uid]))
        .rejects.toThrow(/violates check constraint/);
    });

    it('limits links per email: after 3 in 15 minutes no more are created, and the response does not change', async () => {
      await q(`DELETE FROM buyer_login_tokens WHERE buyer_user_id = (SELECT id FROM buyer_users WHERE email = 'bob@example.test')`);
      const responses = [];
      for (let i = 0; i < 5; i++) responses.push(await requestLink('bob@example.test'));
      expect(holder.sent).toHaveLength(3);
      expect(new Set(responses.map((r) => JSON.stringify(r))).size).toBe(1);
    });

    it('limits requests per IP address without changing the response', async () => {
      const responses = [];
      for (let i = 0; i < 12; i++) responses.push(await requestLink(`unknown${i}@example.test`));
      expect(new Set(responses.map((r) => JSON.stringify(r))).size).toBe(1);
    });

    it('an email failure still gives the same response', async () => {
      holder.failSend = true;
      expect((await requestLink('alice@example.test')).body).toEqual((await requestLink('nobody2@example.test')).body);
    });

    it('a link issued before the user was disabled no longer works', async () => {
      await addUser(buyerA, 'erin@example.test', 'Erin Example');
      await requestLink('erin@example.test');
      const token = lastToken();
      const { POST } = await import('../app/api/admin/buyer-users/[id]/disable/route');
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'erin@example.test'`)).id;
      expect((await POST(req(`/api/admin/buyer-users/${id}/disable`, { body: {} }), { params: { id: String(id) } })).status).toBe(200);
      expect((await verify(token)).status).toBe(401);
    });

    it('refuses sign-in requests from another site', async () => {
      expect((await requestLink('alice@example.test', 'https://evil.example')).status).toBe(403);
      expect((await requestLink('alice@example.test', null)).status).toBe(403);
      expect(holder.sent).toHaveLength(0);
    });
  });

  describe('sessions', () => {
    it('ends straight away when the user is disabled', async () => {
      await addUser(buyerA, 'fay@example.test', 'Fay Example');
      const cookie = await signInAs('fay@example.test');
      expect((await me(cookie)).status).toBe(200);
      const { POST } = await import('../app/api/admin/buyer-users/[id]/disable/route');
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'fay@example.test'`)).id;
      await POST(req(`/api/admin/buyer-users/${id}/disable`, { body: {} }), { params: { id: String(id) } });
      expect((await me(cookie)).status).toBe(401);
      expect(await one(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).toEqual({ action: 'BUYER_USER_DISABLED' });
    });

    it('suspension ends every session and unused link; reactivating does NOT bring old sessions back (fix 1)', async () => {
      const cookie = await signInAs('bob@example.test');
      await requestLink('bob@example.test');
      const pendingToken = lastToken();
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [buyerB]);
      expect((await me(cookie)).status).toBe(401);
      holder.sent = [];
      await requestLink('bob@example.test');
      expect(holder.sent).toHaveLength(0);
      await q(`UPDATE buyers SET application_status = 'ACTIVE' WHERE id = $1`, [buyerB]);
      expect((await me(cookie)).status).toBe(401); // the old session stays dead
      expect((await verify(pendingToken)).status).toBe(401); // the link issued before suspension too
      const fresh = await signInAs('bob@example.test');
      expect((await me(fresh)).status).toBe(200);
    });

    it('a status change that is not a suspension leaves sessions alone, and other buyers are untouched', async () => {
      const bob = await signInAs('bob@example.test');
      const alice = await signInAs('alice@example.test');
      await q(`UPDATE buyers SET agreed_weekly_capacity = 12 WHERE id = $1`, [buyerB]); // no status change
      expect((await me(bob)).status).toBe(200);
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [buyerB]);
      expect((await me(alice)).status).toBe(200); // Alpha's user unaffected by Bravo's suspension
      await q(`UPDATE buyers SET application_status = 'ACTIVE' WHERE id = $1`, [buyerB]);
    });

    it('sign-out ends every session for that user, and an old cookie cannot sign out a newer one', async () => {
      const older = await signInAs('alice@example.test');
      const { POST } = await import('../app/api/buyer/sign-out/route');
      const out = await POST(req('/api/buyer/sign-out', { cookie: older }));
      expect(out.status).toBe(200);
      expect(out.cookies.get('halo_buyer_session')?.value).toBe('');
      expect((await me(older)).status).toBe(401);
      const newer = await signInAs('alice@example.test');
      await POST(req('/api/buyer/sign-out', { cookie: older }));
      expect((await me(newer)).status).toBe(200);
    });

    it('refuses tampered cookies, cookies signed with the admin secret, and admin cookies', async () => {
      const cookie = await signInAs('alice@example.test');
      const [payload, sig] = cookie.split('.');
      const forged = JSON.parse(Buffer.from(payload, 'base64url').toString());
      forged.buyerId = buyerB;
      const forgedPayload = Buffer.from(JSON.stringify(forged)).toString('base64url');
      expect((await me(`${forgedPayload}.${sig}`)).status).toBe(401);

      const { createHmac } = await import('node:crypto');
      const withAdminSecret = createHmac('sha256', process.env.ADMIN_SESSION_SECRET!).update(`buyer:${forgedPayload}`).digest('base64url');
      expect((await me(`${forgedPayload}.${withAdminSecret}`)).status).toBe(401);

      const { createSessionToken } = await import('./adminSession');
      expect((await me(createSessionToken({ id: 1, email: 'owner@halostrategic.com', role: 'owner', sessionVersion: 1 }))).status).toBe(401);
      expect((await me()).status).toBe(401);
    });

    it('a validly signed cookie naming another buyer is still refused (the database is checked)', async () => {
      const { createBuyerSessionToken } = await import('./buyerSession');
      const alice = await one(`SELECT id, email, session_version FROM buyer_users WHERE email = 'alice@example.test'`);
      const cross = createBuyerSessionToken({ id: alice.id, buyerId: buyerB, email: alice.email, sessionVersion: alice.session_version });
      expect((await me(cross)).status).toBe(401);
    });

    it('a buyer session gives no admin access', async () => {
      const cookie = await signInAs('alice@example.test');
      const { getAdminSession } = await import('./adminSession');
      const r = new NextRequest(`${ORIGIN}/api/admin/me`, { headers: { cookie: `halo_admin_session=${cookie}` } });
      expect(getAdminSession(r)).toBeNull();
    });

    it('refuses to run if the buyer secret is the admin secret', async () => {
      const saved = process.env.BUYER_SESSION_SECRET;
      process.env.BUYER_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET;
      try {
        const { createBuyerSessionToken } = await import('./buyerSession');
        expect(() => createBuyerSessionToken({ id: 1, buyerId: 1, email: 'a@example.test', sessionVersion: 1 })).toThrow(/must differ/);
      } finally {
        process.env.BUYER_SESSION_SECRET = saved;
      }
    });

    it('sign-out refuses requests from another site', async () => {
      const cookie = await signInAs('alice@example.test');
      const { POST } = await import('../app/api/buyer/sign-out/route');
      expect((await POST(req('/api/buyer/sign-out', { cookie, origin: 'https://evil.example' }))).status).toBe(403);
      expect((await me(cookie)).status).toBe(200);
    });
  });

  describe('security review fixes 2 to 4', () => {
    it('every sign-in request takes at least the minimum time, for real and unknown emails alike (fix 2)', async () => {
      const { setSignInMinResponseMsForTests } = await import('./buyerRateLimit');
      setSignInMinResponseMsForTests(300);
      for (const email of ['alice@example.test', 'nobody-timing@example.test']) {
        const t0 = Date.now();
        await requestLink(email);
        expect(Date.now() - t0).toBeGreaterThanOrEqual(295);
      }
    });

    it('with no buyer secret: no link is created or emailed, the response is unchanged, and an existing link is not burnt (fix 3)', async () => {
      await requestLink('alice@example.test');
      const unusedToken = lastToken();
      const tokensBefore = (await one(`SELECT count(*)::int AS n FROM buyer_login_tokens`)).n;
      const normal = await requestLink('nobody3@example.test');
      const saved = process.env.BUYER_SESSION_SECRET;
      delete process.env.BUYER_SESSION_SECRET;
      try {
        holder.sent = [];
        const r = await requestLink('alice@example.test');
        expect(r).toEqual(normal);
        expect(holder.sent).toHaveLength(0);
        expect((await one(`SELECT count(*)::int AS n FROM buyer_login_tokens`)).n).toBe(tokensBefore);
        expect((await verify(unusedToken)).status).toBe(503);
        expect((await me('anything.here')).status).toBe(503);
        const { POST } = await import('../app/api/buyer/sign-out/route');
        const out = await POST(req('/api/buyer/sign-out', { cookie: 'anything.here' }));
        expect(out.cookies.get('halo_buyer_session')?.value).toBe('');
      } finally {
        process.env.BUYER_SESSION_SECRET = saved;
      }
      expect((await verify(unusedToken)).status).toBe(200); // still usable once configured
    });

    it('with the buyer secret equal to the admin secret: treated as not configured (fix 3)', async () => {
      const saved = process.env.BUYER_SESSION_SECRET;
      process.env.BUYER_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET;
      try {
        holder.sent = [];
        await requestLink('alice@example.test');
        expect(holder.sent).toHaveLength(0);
      } finally {
        process.env.BUYER_SESSION_SECRET = saved;
      }
    });

    it('every buyer response forbids caching, including errors (fix 4)', async () => {
      const cookie = await signInAs('alice@example.test');
      const { POST: requestPost } = await import('../app/api/buyer/sign-in/request/route');
      const { POST: verifyPost } = await import('../app/api/buyer/sign-in/verify/route');
      const { POST: signOutPost } = await import('../app/api/buyer/sign-out/route');
      const { GET: meGet } = await import('../app/api/buyer/me/route');
      const responses = [
        await requestPost(req('/api/buyer/sign-in/request', { body: { email: 'alice@example.test' } })),
        await requestPost(req('/api/buyer/sign-in/request', { body: { email: 'x@example.test' }, origin: 'https://evil.example' })),
        await verifyPost(req('/api/buyer/sign-in/verify', { body: { token: 'nope' } })),
        await meGet(req('/api/buyer/me', { method: 'GET', cookie })),
        await meGet(req('/api/buyer/me', { method: 'GET' })),
        await signOutPost(req('/api/buyer/sign-out', { cookie })),
      ];
      for (const r of responses) expect(r.headers.get('cache-control')).toBe('no-store, private');
    });
  });

  describe('admin: suspending and reactivating a buyer', () => {
    const suspend = async (reference: string, reason?: string) => {
      const { POST } = await import('../app/api/admin/applications/[reference]/suspend/route');
      return json(await POST(req(`/api/admin/applications/${reference}/suspend`, { body: { action: 'suspend', reason } }), { params: { reference } }));
    };
    const reactivate = async (reference: string) => {
      const { POST } = await import('../app/api/admin/applications/[reference]/suspend/route');
      return json(await POST(req(`/api/admin/applications/${reference}/suspend`, { body: { action: 'reactivate' } }), { params: { reference } }));
    };

    it('requires a reason to suspend, and only an owner may suspend or reactivate', async () => {
      expect((await suspend('HLX-BYR-TEST-A')).status).toBe(400); // no reason
      holder.role = 'reviewer';
      expect((await suspend('HLX-BYR-TEST-A', 'stopped paying')).status).toBe(403);
      expect((await reactivate('HLX-BYR-TEST-A')).status).toBe(403);
      holder.role = 'owner';
    });

    it('refuses to suspend a buyer that is not ACTIVE, and to reactivate one that is not SUSPENDED', async () => {
      const r1 = await suspend('HLX-BYR-TEST-C', 'not active anyway');
      expect(r1.status).toBe(409);
      expect(r1.body.current_status).toBe('PENDING_REVIEW');
      const r2 = await reactivate('HLX-BYR-TEST-A'); // Alpha is ACTIVE, not SUSPENDED
      expect(r2.status).toBe(409);
      expect(r2.body.current_status).toBe('ACTIVE');
    });

    it('suspending ends every session and unused link for that buyer; reactivating needs a fresh sign-in', async () => {
      const cookie = await signInAs('alice@example.test');
      await requestLink('alice@example.test');
      const pendingToken = lastToken();

      const s = await suspend('HLX-BYR-TEST-A', 'breached buyer terms');
      expect(s.status).toBe(200);
      expect(s.body.application_status).toBe('SUSPENDED');
      expect((await me(cookie)).status).toBe(401);
      expect((await verify(pendingToken)).status).toBe(401);
      expect(await one(`SELECT application_status FROM buyers WHERE id = $1`, [buyerA])).toEqual({ application_status: 'SUSPENDED' });
      expect(await one(
        `SELECT actor, action FROM audit_log WHERE entity_type = 'buyer' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [buyerA]
      )).toEqual({ actor: 'owner@halostrategic.com', action: 'BUYER_SUSPENDED' });

      holder.sent = [];
      await requestLink('alice@example.test'); // suspended buyer: same non-committal response, nothing sent
      expect(holder.sent).toHaveLength(0);

      const r = await reactivate('HLX-BYR-TEST-A');
      expect(r.status).toBe(200);
      expect(r.body.application_status).toBe('ACTIVE');
      expect((await me(cookie)).status).toBe(401); // the pre-suspension session stays dead
      expect((await verify(pendingToken)).status).toBe(401); // so does the pre-suspension link
      expect(await one(
        `SELECT actor, action FROM audit_log WHERE entity_type = 'buyer' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [buyerA]
      )).toEqual({ actor: 'owner@halostrategic.com', action: 'BUYER_REACTIVATED' });

      const fresh = await signInAs('alice@example.test');
      expect((await me(fresh)).status).toBe(200);
    });
  });

  describe('admin: re-enabling a disabled buyer user', () => {
    const enable = async (id: number) => {
      const { POST } = await import('../app/api/admin/buyer-users/[id]/enable/route');
      return json(await POST(req(`/api/admin/buyer-users/${id}/enable`, { body: {} }), { params: { id: String(id) } }));
    };

    it('only an owner may re-enable a user; a 403 attempt leaves the user disabled', async () => {
      await addUser(buyerA, 'gina@example.test', 'Gina Example');
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'gina@example.test'`)).id;
      const { POST: disablePost } = await import('../app/api/admin/buyer-users/[id]/disable/route');
      await disablePost(req(`/api/admin/buyer-users/${id}/disable`, { body: {} }), { params: { id: String(id) } });
      holder.role = 'reviewer';
      expect((await enable(id)).status).toBe(403);
      holder.role = 'owner';
      expect(await one(`SELECT disabled_at IS NOT NULL AS disabled FROM buyer_users WHERE id = $1`, [id])).toEqual({ disabled: true });
    });

    it('404s for a user who is not currently disabled', async () => {
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'alice@example.test'`)).id; // never disabled
      expect((await enable(id)).status).toBe(404);
    });

    it('re-enabling lets the person sign in again, but never revives a session or link from before the disable', async () => {
      await addUser(buyerA, 'fiona@example.test', 'Fiona Example');
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'fiona@example.test'`)).id;
      const cookie = await signInAs('fiona@example.test');
      await requestLink('fiona@example.test');
      const pendingToken = lastToken();

      const { POST: disablePost } = await import('../app/api/admin/buyer-users/[id]/disable/route');
      await disablePost(req(`/api/admin/buyer-users/${id}/disable`, { body: {} }), { params: { id: String(id) } });
      expect((await me(cookie)).status).toBe(401);

      const r = await enable(id);
      expect(r.status).toBe(200);
      expect(await one(`SELECT disabled_at, disabled_by FROM buyer_users WHERE id = $1`, [id])).toEqual({ disabled_at: null, disabled_by: null });
      expect(await one(`SELECT action FROM audit_log WHERE entity_type = 'buyer_user' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).toEqual({ action: 'BUYER_USER_ENABLED' });

      expect((await me(cookie)).status).toBe(401); // the pre-disable session stays dead
      expect((await verify(pendingToken)).status).toBe(401); // so does the pre-disable link

      const fresh = await signInAs('fiona@example.test');
      expect((await me(fresh)).status).toBe(200);
    });

    it('re-adding the same email while disabled is still refused, and now points at Enable', async () => {
      await addUser(buyerA, 'harry@example.test', 'Harry Example');
      const id = (await one(`SELECT id FROM buyer_users WHERE email = 'harry@example.test'`)).id;
      const { POST: disablePost } = await import('../app/api/admin/buyer-users/[id]/disable/route');
      await disablePost(req(`/api/admin/buyer-users/${id}/disable`, { body: {} }), { params: { id: String(id) } });
      const r = await addUser(buyerA, 'harry@example.test', 'Harry Example');
      expect(r.status).toBe(409);
      expect(r.body.error).toMatch(/Enable/);
    });
  });

  it('the documented rollback removes both tables, keeps a backup with no usable links, and leaves everything else intact', async () => {
    const usersBefore = (await one(`SELECT count(*)::int AS n FROM buyer_users`)).n;
    await pool.query(rollbackSql());
    expect((await one(`SELECT to_regclass('buyer_users') AS t`)).t).toBeNull();
    expect((await one(`SELECT to_regclass('buyer_login_tokens') AS t`)).t).toBeNull();
    expect((await one(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'buyers_end_buyer_user_sessions'`)).n).toBe(0);
    await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [buyerA]); // buyers still updatable without the trigger
    await q(`UPDATE buyers SET application_status = 'ACTIVE' WHERE id = $1`, [buyerA]);
    expect((await one(`SELECT count(*)::int AS n FROM buyer_users_backup`)).n).toBe(usersBefore);
    const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = 'buyer_login_tokens_backup'`)).map((r: { column_name: string }) => r.column_name);
    expect(cols).not.toContain('token_hash');
    expect(await q(`SELECT * FROM industries ORDER BY id`)).toEqual(snapshot.industries);
    // Re-applying the migrations works after a rollback.
    for (const f of STAGE1_MIGRATIONS) await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    expect((await one(`SELECT count(*)::int AS n FROM buyer_users`)).n).toBe(0);
  });
});
