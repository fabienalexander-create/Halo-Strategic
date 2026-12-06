import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

// Buyer onboarding emails (prepared 2026-12-05, NOT approved). Real, local, throwaway Postgres
// (skipped unless TEST_PG_ADMIN_URL is set; refuses non-local hosts). Resend is replaced by a
// recorder, so no real email is ever sent. Placeholder people and links only.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');
const ORIGIN = 'http://localhost';
const PAY_LINK = 'https://pay.example.test/starter-pack-abc123';

const holder = vi.hoisted(() => ({ db: null as unknown, role: 'owner', sent: [] as Array<{ to: string; subject: string; text: string; html: string }> }));
vi.mock('@netlify/database', () => ({ getDatabase: () => holder.db }));
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (m: { to: string; subject: string; text: string; html: string }) => {
        holder.sent.push({ to: m.to, subject: m.subject, text: m.text, html: m.html });
        return { data: { id: 'test' }, error: null };
      },
    };
  },
}));
vi.mock('./requireAdmin', () => ({
  requireAdmin: vi.fn(async () => ({ session: { adminId: 1, email: 'owner@halostrategic.com', role: holder.role } })),
  requireOwner: vi.fn(async () => holder.role === 'owner'
    ? { session: { adminId: 1, email: 'owner@halostrategic.com', role: 'owner' } }
    : { response: NextResponse.json({ error: 'Owner role required.' }, { status: 403 }) }),
}));

describe.skipIf(!adminUrl)('buyer onboarding emails (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_onboarding`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any;
  let industryId: number;
  let seq = 0;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];
  const mod = () => import('./buyerOnboardingEmail');

  function req(path: string, body?: unknown, cookie?: string) {
    const headers: Record<string, string> = { 'content-type': 'application/json', origin: ORIGIN };
    if (cookie) headers.cookie = `halo_buyer_session=${cookie}`;
    return new NextRequest(`${ORIGIN}${path}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  /** A buyer ready to activate: commercials agreed, onboarding call done, coverage recorded. */
  async function pendingBuyer(opts: { postcodes?: string[]; coverage?: string | null; arrangement?: string; price?: number } = {}) {
    const n = ++seq;
    const ref = `HLX-BYR-ONB-${n}`;
    const id = (await one(
      `INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status, application_reference,
         agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, payment_arrangement_notes, coverage_type, postcodes_covered,
         onboarding_call_completed_at, onboarding_call_conducted_by)
       VALUES ($1, 'Sam Example', $2, '07700900000', $3, 'PENDING_COMMERCIALS', $4, $5, $6, 4, 'Starter pack by Tide link', $7, $8::jsonb, now(), 'owner@halostrategic.com')
       RETURNING id`,
      [`Onboarding Test ${n} Ltd`, `onb${n}@buyer.example.test`, industryId, ref, opts.price ?? 120, opts.arrangement ?? 'exclusive',
        opts.coverage === undefined ? 'regional' : opts.coverage, JSON.stringify(opts.postcodes ?? ['LU1', 'LU2', 'MK9'])])).id as number;
    return { id, ref };
  }
  async function activate(ref: string) {
    const { POST } = await import('../app/api/admin/applications/[reference]/activate/route');
    const res = await POST(req(`/api/admin/applications/${ref}/activate`), { params: { reference: ref } });
    return { status: res.status, body: await res.json() };
  }
  async function setStarterPack(ref: string, body: Record<string, unknown> = { leads: 5, amount: 600, payment_url: PAY_LINK }) {
    const { POST } = await import('../app/api/admin/applications/[reference]/starter-pack/route');
    const res = await POST(req(`/api/admin/applications/${ref}/starter-pack`, body), { params: { reference: ref } });
    return { status: res.status, body: await res.json() };
  }
  async function recordPackage(buyerId: number, extra: Record<string, unknown> = {}) {
    const { POST } = await import('../app/api/admin/buyer-packages/route');
    const res = await POST(req('/api/admin/buyer-packages', {
      buyer_id: buyerId, amount_paid: 600, leads_included: 5, transaction_reference: `TIDE-ONB-${++seq}`, paid_at: new Date().toISOString(), ...extra,
    }));
    return { status: res.status, body: await res.json() };
  }
  const emails = async (buyerId: number, type?: string) =>
    q(`SELECT email_type, period_key, status, buyer_package_id FROM buyer_onboarding_emails WHERE buyer_id = $1 ${type ? 'AND email_type = $2' : ''} ORDER BY id`,
      type ? [buyerId, type] : [buyerId]);
  const sentTo = (email: string) => holder.sent.filter((s) => s.to === email);
  /** Spend one credit the way a real allocation does: through the ledger guard. */
  async function spendCredit(buyerId: number, packageId: number) {
    const lead = (await one(`INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, status)
                             VALUES ($1, 'Placeholder Homeowner', '{"email":"h@homeowner.example.test"}'::jsonb, 'ZZ99 9ZZ', 'QUALIFIED') RETURNING id`, [industryId])).id;
    const conf = (await one(`INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
                             VALUES ($1, $2, 'Test', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), 'x', 'n') RETURNING id`, [lead, buyerId])).id;
    await q(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id)
             VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4)`, [lead, buyerId, packageId, conf]);
  }
  const ageLiveEmail = (buyerId: number, days: number) =>
    q(`UPDATE buyer_onboarding_emails SET sent_at = now() - make_interval(days => $2) WHERE buyer_id = $1 AND email_type = 'BUYER_LIVE'`, [buyerId, days]);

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
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('solar_battery','Solar & Battery',true) ON CONFLICT (slug) DO NOTHING`);
    industryId = (await one(`SELECT id FROM industries WHERE slug = 'solar_battery'`)).id;
  });

  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  });

  beforeEach(() => {
    holder.sent.length = 0;
    holder.role = 'owner';
    process.env.BUYER_ONBOARDING_EMAILS_ENABLED = 'true';
  });

  describe('switched off (the default)', () => {
    it('sends nothing and records nothing while BUYER_ONBOARDING_EMAILS_ENABLED is unset', async () => {
      delete process.env.BUYER_ONBOARDING_EMAILS_ENABLED;
      const b = await pendingBuyer();
      expect((await setStarterPack(b.ref)).status).toBe(200);
      expect((await activate(b.ref)).body.live_email).toEqual({ sent: false, reason: 'disabled' });
      const pkg = await recordPackage(b.id);
      expect(pkg.body.credits_email).toEqual({ sent: false, reason: 'disabled' });
      const { sendStarterPackReminders } = await mod();
      expect(await sendStarterPackReminders(holder.db as never)).toEqual({ sent: 0, skipped: 0 });
      expect(holder.sent).toHaveLength(0);
      expect(await emails(b.id)).toHaveLength(0);
    });
  });

  describe('starter pack field (owner only) and payment verification', () => {
    it('is owner only, needs an https link, a whole number of leads and an amount', async () => {
      const b = await pendingBuyer();
      holder.role = 'reviewer';
      expect((await setStarterPack(b.ref)).status).toBe(403);
      holder.role = 'owner';
      expect((await setStarterPack(b.ref, { leads: 5, amount: 600, payment_url: 'http://pay.example.test/x' })).status).toBe(400);
      expect((await setStarterPack(b.ref, { leads: 0, amount: 600, payment_url: PAY_LINK })).status).toBe(400);
      expect((await setStarterPack(b.ref, { leads: 5, payment_url: PAY_LINK })).status).toBe(400);
      expect((await setStarterPack(b.ref)).status).toBe(200);
      expect(await one(`SELECT starter_pack_leads, starter_pack_amount::text, starter_pack_payment_url, starter_pack_set_by FROM buyers WHERE id = $1`, [b.id]))
        .toEqual({ starter_pack_leads: 5, starter_pack_amount: '600', starter_pack_payment_url: PAY_LINK, starter_pack_set_by: 'owner@halostrategic.com' });
      expect((await one(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'BUYER_STARTER_PACK_SET' AND entity_id = $1`, [b.id])).n).toBe(1);
    });

    it('saving the link or sending "You\'re live" never records a payment or adds credits', async () => {
      const b = await pendingBuyer();
      await setStarterPack(b.ref);
      await activate(b.ref);
      expect(holder.sent.map((m) => m.subject)).toEqual(["You're live on Halo Lead Exchange: start with your 5-lead pack"]);
      expect((await one(`SELECT count(*)::int AS n FROM buyer_packages WHERE buyer_id = $1`, [b.id])).n).toBe(0);
      expect((await one(`SELECT count(*)::int AS n FROM payments p JOIN lead_allocations a ON a.id = p.lead_allocation_id WHERE a.buyer_id = $1`, [b.id])).n).toBe(0);
      expect(await emails(b.id, 'CREDITS_ADDED')).toHaveLength(0);
      // The database refuses a starter pack link that isn't https, even bypassing the route.
      await expect(q(`UPDATE buyers SET starter_pack_payment_url = 'javascript:alert(1)' WHERE id = $1`, [b.id])).rejects.toThrow(/buyers_starter_pack_check/);
    });
  });

  describe('"You\'re live"', () => {
    it('goes out once on activation with the buyer\'s own agreed terms, coverage, pack and payment link', async () => {
      const b = await pendingBuyer({ postcodes: ['LU1', 'MK9'], price: 120, arrangement: 'exclusive' });
      await setStarterPack(b.ref, { leads: 5, amount: 600, payment_url: PAY_LINK });
      expect(holder.sent).toHaveLength(0); // not live yet, so nothing on saving the pack
      const res = await activate(b.ref);
      expect(res.status).toBe(200);
      expect(res.body.live_email).toEqual({ sent: true });
      const [m] = holder.sent;
      expect(m.to).toBe(`onb${seq}@buyer.example.test`);
      expect(m.subject).toBe("You're live on Halo Lead Exchange: start with your 5-lead pack");
      for (const fact of ['£120', 'Exclusive', 'LU1, MK9', '5 verified enquiries for £600', PAY_LINK, 'Solar & Battery', b.ref, 'Up to: 4 leads a week']) {
        expect(m.text).toContain(fact);
      }
      expect(m.html).toContain(PAY_LINK);
      expect(m.text).not.toContain('dashboard'); // nobody at this buyer can sign in yet
      // Saving the pack again, or activating again, never sends a second one.
      await setStarterPack(b.ref, { leads: 5, amount: 600, payment_url: `${PAY_LINK}-v2` });
      const { sendBuyerLive } = await mod();
      expect(await sendBuyerLive(holder.db as never, b.id)).toEqual({ sent: false, reason: 'already sent' });
      expect(holder.sent).toHaveLength(1);
      expect(await emails(b.id, 'BUYER_LIVE')).toEqual([{ email_type: 'BUYER_LIVE', period_key: 'once', status: 'SENT', buyer_package_id: null }]);
    });

    it('if the pack is saved after activation, goes out then; includes the dashboard link only for an enabled user', async () => {
      const b = await pendingBuyer();
      expect((await activate(b.ref)).body.live_email).toEqual({ sent: false, reason: 'no starter pack set' });
      await q(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, $2, 'Sam Example', 'x')`, [b.id, `user${seq}@buyer.example.test`]);
      const res = await setStarterPack(b.ref);
      expect(res.body.live_email).toEqual({ sent: true });
      expect(holder.sent[0].text).toContain('/account');
      const other = await pendingBuyer();
      await q(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by, disabled_at, disabled_by) VALUES ($1, $2, 'Off User', 'x', now(), 'x')`, [other.id, `off${seq}@buyer.example.test`]);
      await setStarterPack(other.ref);
      await activate(other.ref);
      expect(holder.sent[1].text).not.toContain('/account');
    });

    it('is skipped, never filled in, when coverage is missing; never sent to a suspended buyer or one that already has credits', async () => {
      const { sendBuyerLive } = await mod();
      const noCoverage = await pendingBuyer({ postcodes: [], coverage: 'regional' });
      await setStarterPack(noCoverage.ref);
      expect((await activate(noCoverage.ref)).body.live_email).toEqual({ sent: false, reason: 'no coverage recorded' });

      const suspended = await pendingBuyer();
      await setStarterPack(suspended.ref);
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [suspended.id]);
      expect(await sendBuyerLive(holder.db as never, suspended.id)).toEqual({ sent: false, reason: 'buyer is not active' });

      const existing = await pendingBuyer();
      await activate(existing.ref);
      await recordPackage(existing.id);
      holder.sent.length = 0;
      expect((await setStarterPack(existing.ref)).body.live_email).toEqual({ sent: false, reason: 'buyer already has a package' });
      expect(holder.sent.filter((s) => s.subject.startsWith("You're live"))).toHaveLength(0);
    });
  });

  describe('starter pack reminder', () => {
    it('goes out once, 3 days after "You\'re live", only while no package is recorded', async () => {
      const { sendStarterPackReminders } = await mod();
      const b = await pendingBuyer();
      await setStarterPack(b.ref);
      await activate(b.ref);
      holder.sent.length = 0;
      await ageLiveEmail(b.id, 2);
      await sendStarterPackReminders(holder.db as never);
      expect(sentTo(`onb${seq}@buyer.example.test`)).toHaveLength(0); // not due yet
      await ageLiveEmail(b.id, 3);
      await sendStarterPackReminders(holder.db as never);
      await sendStarterPackReminders(holder.db as never);
      const reminders = holder.sent.filter((s) => s.subject === 'Your starter pack is ready when you are');
      expect(reminders).toHaveLength(1);
      expect(reminders[0].text).toContain(PAY_LINK);
      expect(reminders[0].text).toContain('5 verified enquiries for £600');
    });

    it('stops as soon as a package is recorded, and never goes to a suspended buyer', async () => {
      const { sendStarterPackReminders, sendStarterPackReminder } = await mod();
      const paid = await pendingBuyer();
      await setStarterPack(paid.ref);
      await activate(paid.ref);
      await ageLiveEmail(paid.id, 5);
      await recordPackage(paid.id);
      const suspended = await pendingBuyer();
      await setStarterPack(suspended.ref);
      await activate(suspended.ref);
      await ageLiveEmail(suspended.id, 5);
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [suspended.id]);
      holder.sent.length = 0;
      await sendStarterPackReminders(holder.db as never);
      expect(holder.sent.filter((s) => s.subject === 'Your starter pack is ready when you are')).toHaveLength(0);
      expect(await sendStarterPackReminder(holder.db as never, paid.id)).toEqual({ sent: false, reason: 'package already recorded' });
      expect(await emails(paid.id, 'STARTER_PACK_REMINDER')).toHaveLength(0);
    });
  });

  describe('"Credits added"', () => {
    it('goes out once per recorded package, with the credits and the actual expiry date', async () => {
      const b = await pendingBuyer();
      await activate(b.ref);
      const res = await recordPackage(b.id, { amount_paid: 600, leads_included: 5, paid_at: '2026-12-05T10:00:00Z' });
      expect(res.status).toBe(201);
      expect(res.body.credits_email).toEqual({ sent: true });
      const m = holder.sent.find((s) => s.subject.includes('added'))!;
      expect(m.subject).toBe('5 credits added to your Halo Lead Exchange account');
      const expiry = new Date(res.body.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
      expect(m.text).toContain(`Expires: ${expiry}`);
      expect(m.text).toContain('£600, paid 5 December 2026');
      const { sendCreditsAdded } = await mod();
      expect(await sendCreditsAdded(holder.db as never, res.body.id)).toEqual({ sent: false, reason: 'already sent' });
      expect(await emails(b.id, 'CREDITS_ADDED')).toEqual([{ email_type: 'CREDITS_ADDED', period_key: String(res.body.id), status: 'SENT', buyer_package_id: res.body.id }]);
    });

    it('says "no expiry" for a pre-ledger package and counts only the credits left; skips £0 test packages and suspended buyers', async () => {
      const b = await pendingBuyer();
      await activate(b.ref);
      const pre = await recordPackage(b.id, {
        amount_paid: 425, leads_included: 5, recorded_as_pre_ledger: true, opening_leads_used: 2,
        verified_at: '2026-11-07T12:00:00Z', paid_at: '2026-11-07T12:00:00Z', pre_ledger_note: 'Paid by Tide link before the ledger.',
      });
      expect(pre.status).toBe(201);
      const m = holder.sent.find((s) => s.subject.includes('added'))!;
      expect(m.subject).toBe('3 credits added to your Halo Lead Exchange account');
      expect(m.text).toContain('Expires: No expiry');
      expect(m.text).toContain('no expiry date');

      const zero = await recordPackage(b.id, { amount_paid: 0, leads_included: 1 });
      expect(zero.body.credits_email).toEqual({ sent: false, reason: 'internal £0 package' });

      // A suspended buyer gets nothing, even for a package recorded before the suspension.
      const s = await pendingBuyer();
      await activate(s.ref);
      delete process.env.BUYER_ONBOARDING_EMAILS_ENABLED;
      const sPkg = (await recordPackage(s.id)).body.id as number;
      process.env.BUYER_ONBOARDING_EMAILS_ENABLED = 'true';
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [s.id]);
      const { sendCreditsAdded } = await mod();
      expect(await sendCreditsAdded(holder.db as never, sPkg)).toEqual({ sent: false, reason: 'buyer is not active' });
    });
  });

  describe('"Running low"', () => {
    it('goes out once when the balance reaches 1, states the agreed pay-per-lead price, and again only after a new package', async () => {
      const { sendCreditsRunningLowIfNeeded } = await mod();
      const b = await pendingBuyer({ price: 120, arrangement: 'shared' });
      await activate(b.ref);
      const pkg = (await recordPackage(b.id, { amount_paid: 360, leads_included: 3 })).body.id as number;
      holder.sent.length = 0;
      await spendCredit(b.id, pkg); // 2 left
      expect(await sendCreditsRunningLowIfNeeded(holder.db as never, b.id)).toEqual({ sent: false, reason: 'balance is 2' });
      await spendCredit(b.id, pkg); // 1 left
      expect(await sendCreditsRunningLowIfNeeded(holder.db as never, b.id)).toEqual({ sent: true });
      expect(await sendCreditsRunningLowIfNeeded(holder.db as never, b.id)).toEqual({ sent: false, reason: 'already sent' });
      const m = holder.sent[0];
      expect(m.subject).toBe('1 credit left on your Halo Lead Exchange account');
      expect(m.text).toContain('pay-per-lead at your agreed £120 per lead');
      await spendCredit(b.id, pkg); // 0 left
      expect(await sendCreditsRunningLowIfNeeded(holder.db as never, b.id)).toEqual({ sent: false, reason: 'balance is 0' });
      // Top up: a new package starts a new period, so the next time they reach 1 they hear again.
      const pkg2 = (await recordPackage(b.id, { amount_paid: 240, leads_included: 2 })).body.id as number;
      await spendCredit(b.id, pkg2);
      expect(await sendCreditsRunningLowIfNeeded(holder.db as never, b.id)).toEqual({ sent: true });
      expect((await emails(b.id, 'CREDITS_RUNNING_LOW')).map((e: { period_key: string }) => e.period_key)).toEqual([`VERIFIED_ENQUIRY:${pkg}`, `VERIFIED_ENQUIRY:${pkg2}`]);
    });

    it('is triggered by a real dashboard unlock that leaves one credit', async () => {
      const b = await pendingBuyer();
      await activate(b.ref);
      const pkg = (await recordPackage(b.id, { amount_paid: 240, leads_included: 2 })).body.id as number;
      await q(`UPDATE buyers SET dashboard_unlock_enabled = true WHERE id = $1`, [b.id]);
      const u = await one(`INSERT INTO buyer_users (buyer_id, email, full_name, added_by) VALUES ($1, $2, 'Sam Example', 'x') RETURNING id, session_version`, [b.id, `dash${seq}@buyer.example.test`]);
      const { createBuyerSessionToken } = await import('./buyerSession');
      const cookie = createBuyerSessionToken({ id: u.id, buyerId: b.id, email: `dash${seq}@buyer.example.test`, sessionVersion: u.session_version });
      const lead = (await one(`INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, status)
                               VALUES ($1, 'Placeholder Homeowner', '{"email":"h@homeowner.example.test"}'::jsonb, 'ZZ99 9ZZ', 'Test', 'Test', 'QUALIFIED') RETURNING id`, [industryId])).id;
      await q(`INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
               VALUES ($1, $2, 'Test', 'p', 'w', 'Yes', 'ADMIN_AFTER_CALL', now(), 'x', 'n')`, [lead, b.id]);
      const { createCreditOffer } = await import('./buyerOffers');
      const offer = await createCreditOffer(pool, 'owner@halostrategic.com', { leadId: lead, buyerId: b.id });
      holder.sent.length = 0;
      const unlock = await import('../app/api/buyer/offers/[id]/unlock/route');
      const res = await unlock.POST(req(`/api/buyer/offers/${offer.id}/unlock`, undefined, cookie), { params: { id: String(offer.id) } });
      expect(res.status).toBe(200);
      expect((await one(`SELECT credits_remaining FROM package_balances WHERE buyer_package_id = $1`, [pkg])).credits_remaining).toBe(1);
      expect(holder.sent.filter((s) => s.subject === '1 credit left on your Halo Lead Exchange account')).toHaveLength(1);
    });

    it('never goes to a suspended buyer', async () => {
      const { sendCreditsRunningLowIfNeeded } = await mod();
      const b = await pendingBuyer({ arrangement: 'shared' });
      await activate(b.ref);
      const pkg = (await recordPackage(b.id, { amount_paid: 240, leads_included: 2 })).body.id as number;
      await spendCredit(b.id, pkg);
      await q(`UPDATE buyers SET application_status = 'SUSPENDED' WHERE id = $1`, [b.id]);
      expect(await sendCreditsRunningLowIfNeeded(holder.db as never, b.id)).toEqual({ sent: false, reason: 'buyer is not active' });
    });
  });

  it('an existing buyer (activated before these emails) never gets "You\'re live" or the reminder, even with no package recorded', async () => {
    const { sendStarterPackReminders, sendStarterPackReminder, sendBuyerLive } = await mod();
    const b = await pendingBuyer();
    await activate(b.ref);
    await q(`UPDATE buyers SET went_active_at = '2026-11-07T12:00:00Z' WHERE id = $1`, [b.id]); // like James
    holder.sent.length = 0;
    const saved = await setStarterPack(b.ref, { leads: 5, amount: 400, payment_url: PAY_LINK });
    expect(saved.status).toBe(200);
    expect(saved.body.live_email).toEqual({ sent: false, reason: 'existing buyer (activated before onboarding emails)' });
    // Even if a "You're live" row exists from before this rule (James, 6 Dec), no reminder follows.
    await q(`INSERT INTO buyer_onboarding_emails (buyer_id, email_type, period_key, recipient, status, sent_at)
             VALUES ($1, 'BUYER_LIVE', 'once', 'x@buyer.example.test', 'SENT', now() - interval '5 days')`, [b.id]);
    await sendStarterPackReminders(holder.db as never);
    expect(await sendStarterPackReminder(holder.db as never, b.id)).toEqual({ sent: false, reason: 'existing buyer (activated before onboarding emails)' });
    expect(await sendBuyerLive(holder.db as never, b.id)).toEqual({ sent: false, reason: 'existing buyer (activated before onboarding emails)' });
    expect(holder.sent).toHaveLength(0);
  });

  it('onboarding emails show in the admin email log, without a retry', async () => {
    const b = await pendingBuyer();
    await setStarterPack(b.ref);
    await activate(b.ref);
    const { GET } = await import('../app/api/admin/emails/route');
    const res = await GET(new NextRequest(`${ORIGIN}/api/admin/emails`));
    expect(res.status).toBe(200);
    const body = await res.json();
    const row = body.emails.find((e: { kind: string; reference: string }) => e.kind === 'onboarding' && e.reference === b.ref);
    expect(row).toMatchObject({ email_type: 'BUYER_LIVE', status: 'SENT' });
    expect(body.counts.SENT).toBeGreaterThan(0);
  });

  it('the documented rollback removes the new table and columns cleanly', async () => {
    const sql = readFileSync(join(migrationsDir, '20261205100000_buyer_onboarding_emails.sql'), 'utf8')
      .split('-- Rollback (safe at any time; nothing references the table):')[1].split('\n\n')[0]
      .split('\n').map((l) => l.replace(/^--\s?/, '')).join('\n');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      const cols = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'buyers' AND column_name LIKE 'starter_pack%'`);
      expect(cols.rows).toHaveLength(0);
      expect((await client.query(`SELECT to_regclass('buyer_onboarding_emails') AS t`)).rows[0].t).toBeNull();
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
