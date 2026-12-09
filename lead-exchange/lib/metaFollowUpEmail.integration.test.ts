import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { sqlFromClient } from './smsVerification';

// The Meta ad journey with SMS off (Fabien, 2026-12-08): a Meta Instant Form lead arrives, the
// homeowner is emailed their single-use link, and using the link from that email completes the
// lead so it can be allocated. Real local Postgres; Resend is mocked, so nothing is sent.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const dir = join(__dirname, '..', 'netlify', 'database', 'migrations');

const sendMock = vi.hoisted(() => vi.fn());
vi.mock('resend', () => ({ Resend: vi.fn(() => ({ emails: { send: sendMock } })) }));

describe.skipIf(!adminUrl)('Meta follow-up email (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_fuemail`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pgClient: any, pgPool: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let db: any;
  const q = async (t: string, v: unknown[] = []) => (await pgClient.query(t, v)).rows;

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pgClient = new Client({ connectionString: url.toString() });
    await pgClient.connect();
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await pgClient.query(readFileSync(join(dir, f), 'utf8'));
    await pgClient.query(`UPDATE industries SET is_enabled = true WHERE slug IN ('spray_foam_removal','solar_battery','roofing')`);
    await pgClient.query(`INSERT INTO admin_users (email, password_hash) VALUES ('admin@example.com', 'x')`);
    pgPool = new Pool({ connectionString: url.toString(), max: 5 });
    db = {
      sql: sqlFromClient(pgClient).sql,
      pool: { connect: async () => { const c = await pgPool.connect(); return { query: (t: string, v?: unknown[]) => c.query(t, v), release: () => c.release() }; } },
    };
  });

  afterAll(async () => {
    await pgPool?.end();
    await pgClient?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

  beforeEach(() => {
    process.env.META_HOMEOWNER_LEADS_WEBHOOK_SECRET = 'test-secret';
    process.env.HOMEOWNER_EMAILS_ENABLED = 'true';
    process.env.RESEND_API_KEY = 're_test';
    delete process.env.SMS_VERIFICATION_ENABLED;
    delete process.env.META_FOLLOW_UP_SMS_ENABLED;
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: 'msg_test' }, error: null });
  });

  async function ingest(mapped: Record<string, unknown>, metaLeadId: string) {
    vi.resetModules();
    vi.doMock('@netlify/database', () => ({ getDatabase: () => db }));
    const { POST } = await import('../app/api/integrations/meta-homeowner-leads/route');
    return POST(new NextRequest('https://example.com/api/integrations/meta-homeowner-leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-halo-integration-secret': 'test-secret' },
      body: JSON.stringify({ meta_lead_id: metaLeadId, mapped }),
    }));
  }

  async function complete(token: string, answers: Record<string, unknown>) {
    vi.resetModules();
    vi.doMock('@netlify/database', () => ({ getDatabase: () => db }));
    const { POST } = await import('../app/api/homeowner-enquiries/complete/route');
    return POST(new NextRequest('https://example.com/api/homeowner-enquiries/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200)}` },
      body: JSON.stringify({ token, consent_contact: true, consent_share_buyer: true, privacy_consent: true, ...answers }),
    }));
  }

  // Homeowner emails vs the internal admin alerts, both sent through the mocked provider.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sent = () => sendMock.mock.calls.map((c: any[]) => c[0]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const homeownerMail = () => sent().filter((m: any) => !String(m.subject).startsWith('[Internal]'));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const adminMail = () => sent().filter((m: any) => String(m.subject).startsWith('[Internal]'));

  // Exactly what the live five-question Instant Form sends.
  const FIVE_QUESTIONS = {
    industry_slug: 'spray_foam_removal', homeowner_name: 'Test Homeowner', mobile: '+447700900123',
    email: 'homeowner@example.com', postcode: 'N15 5DF', ownership_answer: ['yes'],
  };

  const linkIn = (text: string, page: string) => {
    const m = new RegExp(`https://halostrategic\\.com/leads-exchange/${page}/complete\\?token=([A-Za-z0-9_-]{43})`).exec(text);
    return m ? m[1] : null;
  };

  it('spray foam: emails the homeowner once, and the link in that email completes the lead to NEW', async () => {
    const res = await ingest(FIVE_QUESTIONS, 'fu:spray');
    const data = await res.json();
    expect(res.status).toBe(201);
    expect(data.status).toBe('QUALIFICATION_PENDING');

    expect(homeownerMail()).toHaveLength(1);
    const msg = homeownerMail()[0];
    expect(msg.to).toBe('homeowner@example.com');
    expect(msg.from).toBe('Halo Strategic <hello@halostrategic.com>');
    expect(msg.subject).toBe('Please finish your Spray Foam Removal enquiry');
    const token = linkIn(msg.text, 'spray-foam-removal');
    expect(token).not.toBeNull();
    expect(msg.html).toContain(`spray-foam-removal/complete?token=${token}`);
    expect(msg.text).toContain(data.reference);
    expect(msg.text).not.toMatch(/—|–/);

    const row = (await q(`SELECT email_type, status, recipient, provider_message_id FROM homeowner_emails WHERE lead_id = $1`, [data.lead_id]));
    expect(row).toEqual([{ email_type: 'HOMEOWNER_FOLLOW_UP', status: 'SENT', recipient: 'homeowner@example.com', provider_message_id: 'msg_test' }]);

    // The admin is told straight away, including that the homeowner was emailed their link.
    expect(adminMail()).toHaveLength(1);
    expect(adminMail()[0]).toMatchObject({ to: 'admin@example.com', subject: `[Internal] New Meta lead ${data.reference}: waiting for the homeowner to finish` });
    expect(adminMail()[0].text).toContain('We emailed the homeowner their link');
    expect(adminMail()[0].text).toContain('+447700900123');

    const done = await complete(token!, { reason_for_enquiry: 'Selling the property', timeframe: 'Within 3 months', preferred_contact_method: 'Phone' });
    expect(done.status).toBe(200);
    expect((await q(`SELECT status FROM leads WHERE id = $1`, [data.lead_id]))[0].status).toBe('NEW');
    // ...and again when the homeowner finishes, so it can be allocated.
    expect(adminMail()).toHaveLength(2);
    expect(adminMail()[1].subject).toBe(`[Internal] Meta lead ${data.reference} finished: ready to review`);
  });

  it('solar: the email names solar and links to the solar page, which completes the lead', async () => {
    const data = await (await ingest({ ...FIVE_QUESTIONS, industry_slug: 'solar_battery', email: 'solar@example.com' }, 'fu:solar')).json();
    const msg = homeownerMail()[0];
    expect(msg.subject).toBe('Please finish your Solar & Battery enquiry');
    const token = linkIn(msg.text, 'solar-battery');
    expect(token).not.toBeNull();
    const done = await complete(token!, { interest_type: 'Solar panels only', timeframe: 'Within 1 month', preferred_contact_method: 'Email' });
    expect(done.status).toBe(200);
    expect((await q(`SELECT status FROM leads WHERE id = $1`, [data.lead_id]))[0].status).toBe('NEW');
  });

  it('a repeated Meta delivery of the same lead sends no second email', async () => {
    await ingest({ ...FIVE_QUESTIONS, email: 'dup@example.com' }, 'fu:dup');
    const again = await ingest({ ...FIVE_QUESTIONS, email: 'dup@example.com' }, 'fu:dup');
    expect((await again.json()).duplicate).toBe(true);
    expect(homeownerMail()).toHaveLength(1);
    expect(adminMail()).toHaveLength(1);
  });

  it('sends nothing when the homeowner email switch is off, and nothing without an email address', async () => {
    process.env.HOMEOWNER_EMAILS_ENABLED = 'false';
    expect((await ingest(FIVE_QUESTIONS, 'fu:off')).status).toBe(201);
    process.env.HOMEOWNER_EMAILS_ENABLED = 'true';
    expect((await ingest({ ...FIVE_QUESTIONS, email: undefined }, 'fu:noemail')).status).toBe(201);
    expect(homeownerMail()).toHaveLength(0);
    // With no email address, the admin alert says to phone them instead.
    expect(adminMail().at(-1).text).toContain('could NOT be emailed their link');
  });

  it('roofing (no completion page) gets no email', async () => {
    expect((await ingest({ ...FIVE_QUESTIONS, industry_slug: 'roofing' }, 'fu:roof')).status).toBe(201);
    expect(homeownerMail()).toHaveLength(0);
  });

  it('a lead that already has everything (no link needed) gets no follow-up email', async () => {
    const full = { ...FIVE_QUESTIONS, reason_for_enquiry: 'Selling the property', timeframe: 'Within 3 months', preferred_contact_method: 'Phone', consent_contact: true };
    const data = await (await ingest(full, 'fu:full')).json();
    expect(homeownerMail()).toHaveLength(0);
    expect(adminMail()[0].subject).toBe(`[Internal] Meta lead ${data.reference} finished: ready to review`);
  });

  it('the daily check counts Meta leads still unfinished after 2 days (and only those)', async () => {
    const { collectIssues } = await import('./opsDigest');
    const before = (await collectIssues(db)).find((i) => i.area === 'Meta leads')?.count ?? 0;
    const data = await (await ingest({ ...FIVE_QUESTIONS, email: 'old@example.com' }, 'fu:old')).json();
    expect((await collectIssues(db)).find((i) => i.area === 'Meta leads')?.count ?? 0).toBe(before);
    await q(`UPDATE leads SET created_at = now() - interval '3 days' WHERE id = $1`, [data.lead_id]);
    expect((await collectIssues(db)).find((i) => i.area === 'Meta leads')?.count).toBe(before + 1);
  });

  it('a provider failure is recorded and never breaks the lead intake', async () => {
    sendMock.mockResolvedValueOnce({ data: null, error: { message: 'domain not verified' } });
    const res = await ingest({ ...FIVE_QUESTIONS, email: 'fail@example.com' }, 'fu:fail');
    const data = await res.json();
    expect(res.status).toBe(201);
    const row = (await q(`SELECT status, error_message FROM homeowner_emails WHERE lead_id = $1`, [data.lead_id]))[0];
    expect(row).toEqual({ status: 'FAILED', error_message: 'domain not verified' });
  });
});
