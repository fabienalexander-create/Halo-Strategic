import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Homeowner emails (prepared 2026-12-01). Real, local, throwaway Postgres with every migration
// applied (skipped unless TEST_PG_ADMIN_URL is set; refuses non-local hosts). The email provider is
// mocked: nothing is ever sent anywhere. Contact details are placeholders: the repo is public.
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const isLocal = !!adminUrl && ['localhost', '127.0.0.1', '::1'].includes(new URL(adminUrl).hostname);
const require = createRequire(import.meta.url);
const migrationsDir = join(__dirname, '..', 'netlify', 'database', 'migrations');

const sendMock = vi.hoisted(() => vi.fn());
vi.mock('resend', () => ({ Resend: vi.fn(() => ({ emails: { send: sendMock } })) }));

import { sendHomeownerEnquiryReceived, sendHomeownerMatched } from './homeownerEmail';

describe.skipIf(!adminUrl)('homeowner emails (real Postgres)', () => {
  const dbName = `lx_test_${Date.now()}_homeowner_emails`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any, db: any;
  let industryId: number, buyerId: number, otherBuyerId: number;
  const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;
  const one = async (text: string, values: unknown[] = []) => (await q(text, values))[0];

  async function newLead(opts: { consent?: boolean; email?: string | null; status?: string } = {}) {
    const contact = JSON.stringify({ mobile: '+447700900123', email: opts.email === undefined ? 'homeowner@example.test' : opts.email });
    const answers = JSON.stringify({ consent_contact: opts.consent ?? true, consent_share_buyer: true });
    return (await one(
      `INSERT INTO leads (industry_id, homeowner_name, homeowner_contact, postcode, property_type, service_requirement, qualification_answers, status)
       VALUES ($1, 'Sam Example', $2::jsonb, 'MK15 9AA', 'House', 'Solar panels', $3::jsonb, $4) RETURNING id`,
      [industryId, contact, answers, opts.status ?? 'NEW'])).id as number;
  }
  async function confirm(leadId: number, buyer = buyerId, business = 'Example Solar Ltd') {
    return (await one(
      `INSERT INTO homeowner_confirmations (lead_id, buyer_id, named_business, purpose, wording_used, homeowner_response, method, confirmed_at, recorded_by, notes)
       VALUES ($1, $2, $3, 'to contact you about your enquiry', 'Happy to be introduced?', 'Yes please', 'ADMIN_AFTER_CALL', now(), 'admin@halostrategic.com', 'Called homeowner')
       RETURNING id`, [leadId, buyer, business])).id as number;
  }
  // A package-covered allocation (no payment needed), optionally released.
  async function allocation(opts: { release?: boolean; buyer?: number; business?: string; consent?: boolean; email?: string | null } = {}) {
    const buyer = opts.buyer ?? buyerId;
    const leadId = await newLead({ consent: opts.consent, email: opts.email });
    const conf = await confirm(leadId, buyer, opts.business);
    const pkg = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                            VALUES ($1, 425, 5, $2, now(), 'x') RETURNING id`, [buyer, `T-${Math.random()}`])).id;
    const allocationId = (await one(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id)
                                     VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4) RETURNING id`, [leadId, buyer, pkg, conf])).id as number;
    if (opts.release !== false) {
      await q(`INSERT INTO deliveries (lead_allocation_id, delivered_at, status) VALUES ($1, now(), 'SENT')`, [allocationId]);
    }
    return { allocationId, leadId, conf };
  }
  const sentRows = (leadId: number) => q(`SELECT * FROM homeowner_emails WHERE lead_id = $1`, [leadId]);

  beforeAll(async () => {
    if (!isLocal) throw new Error('TEST_PG_ADMIN_URL must point at localhost. Refusing to run.');
    const { Client, Pool } = require('pg');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    pool = new Pool({ connectionString: url.toString(), max: 8 });
    db = {
      sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ''), '');
        return (await pool.query(text, values)).rows;
      },
    };
    for (const f of readdirSync(migrationsDir).filter((n) => n.endsWith('.sql')).sort()) {
      await pool.query(readFileSync(join(migrationsDir, f), 'utf8'));
    }
    await q(`INSERT INTO industries (slug, name, is_enabled) VALUES ('solar_battery','Solar & Battery',true) ON CONFLICT (slug) DO NOTHING`);
    industryId = (await one(`SELECT id FROM industries WHERE slug = 'solar_battery'`)).id;
    const buyer = async (name: string, ref: string) => (await one(`
      INSERT INTO buyers (company_name, contact_name, contact_email, telephone, industry_id, application_status,
        agreed_price_per_lead, exclusivity_arrangement, agreed_weekly_capacity, coverage_type,
        onboarding_call_completed_at, onboarding_call_conducted_by, application_reference)
      VALUES ($1, $1, $2, '07700900000', $3, 'ACTIVE', 85, 'shared', 40, 'national', now(), 'x', $4) RETURNING id`,
      [name, `${ref.toLowerCase()}@example.test`, industryId, ref])).id as number;
    buyerId = await buyer('Example Solar Ltd', 'HLX-BYR-TEST-HO-1');
    otherBuyerId = await buyer('Other Solar Ltd', 'HLX-BYR-TEST-HO-2');
  });

  afterAll(async () => {
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.end();
  });

  beforeEach(() => {
    process.env.HOMEOWNER_EMAILS_ENABLED = 'true';
    process.env.RESEND_API_KEY = 'test-key-not-real';
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: 'msg_test' }, error: null });
  });
  afterEach(() => {
    delete process.env.HOMEOWNER_EMAILS_ENABLED;
    delete process.env.RESEND_API_KEY;
  });

  describe('switched off by default', () => {
    it('sends nothing and writes nothing unless HOMEOWNER_EMAILS_ENABLED is "true"', async () => {
      const leadId = await newLead();
      const { allocationId, leadId: l2 } = await allocation();
      for (const v of [undefined, '', '1', 'yes', 'TRUE']) {
        if (v === undefined) delete process.env.HOMEOWNER_EMAILS_ENABLED; else process.env.HOMEOWNER_EMAILS_ENABLED = v;
        expect(await sendHomeownerEnquiryReceived(db, leadId)).toEqual({ sent: false, reason: 'disabled' });
        expect(await sendHomeownerMatched(db, allocationId)).toEqual({ sent: false, reason: 'disabled' });
      }
      expect(sendMock).not.toHaveBeenCalled();
      expect(await sentRows(leadId)).toHaveLength(0);
      expect(await sentRows(l2)).toHaveLength(0);
    });
  });

  describe('enquiry received', () => {
    it('confirms receipt once, to the homeowner, without promising a match', async () => {
      const leadId = await newLead();
      expect(await sendHomeownerEnquiryReceived(db, leadId)).toEqual({ sent: true });
      expect(await sendHomeownerEnquiryReceived(db, leadId)).toEqual({ sent: false, reason: 'already sent' });
      expect(sendMock).toHaveBeenCalledTimes(1);
      const msg = sendMock.mock.calls[0][0];
      expect(msg.to).toBe('homeowner@example.test');
      expect(msg.replyTo).toBe('hello@halostrategic.com');
      expect(msg.subject).toBe("We've received your Solar & Battery enquiry");
      expect(msg.text).toContain("doesn't mean it has been matched yet");
      expect(msg.text).toContain('MK15');
      expect(msg.text).not.toContain('9AA');            // never the full postcode
      expect(msg.html).not.toContain('+447700900123');  // never their phone number
      const rows = await sentRows(leadId);
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('SENT');
      expect(rows[0].email_type).toBe('HOMEOWNER_ENQUIRY_RECEIVED');
    });

    it('does not send without contact consent, without an email address, or for a Meta lead still being qualified', async () => {
      expect((await sendHomeownerEnquiryReceived(db, await newLead({ consent: false }))).sent).toBe(false);
      expect((await sendHomeownerEnquiryReceived(db, await newLead({ email: null }))).sent).toBe(false);
      expect((await sendHomeownerEnquiryReceived(db, await newLead({ status: 'QUALIFICATION_PENDING' }))).sent).toBe(false);
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('sends only once when the same trigger fires simultaneously', async () => {
      const leadId = await newLead();
      const results = await Promise.all([1, 2, 3, 4].map(() => sendHomeownerEnquiryReceived(db, leadId)));
      expect(results.filter((r) => r.sent).length).toBe(1);
      expect(sendMock).toHaveBeenCalledTimes(1);
      expect(await sentRows(leadId)).toHaveLength(1);
    });
  });

  describe('business matched', () => {
    it('names the business exactly as agreed, only after release, once', async () => {
      const { allocationId, leadId } = await allocation({ business: 'Example Solar & Sons <Ltd>' });
      expect(await sendHomeownerMatched(db, allocationId)).toEqual({ sent: true });
      expect(await sendHomeownerMatched(db, allocationId)).toEqual({ sent: false, reason: 'already sent' });
      const msg = sendMock.mock.calls[0][0];
      expect(msg.subject).toBe('Your Solar & Battery enquiry: Example Solar & Sons <Ltd> will be in touch');
      expect(msg.html).toContain('Example Solar &amp; Sons &lt;Ltd&gt;');   // escaped in HTML
      expect(msg.html).not.toContain('<Ltd>');
      expect(msg.text).toContain("You're under no obligation");
      expect(msg.html).not.toContain('example.test');                       // no buyer contact details
      const rows = await sentRows(leadId);
      expect(rows).toHaveLength(1);
      expect(rows[0].lead_allocation_id).toBe(allocationId);
    });

    it('does not send before the lead has been released to the business', async () => {
      const { allocationId } = await allocation({ release: false });
      expect(await sendHomeownerMatched(db, allocationId)).toEqual({ sent: false, reason: 'not released to the business yet' });
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('does not send once the homeowner has withdrawn their agreement', async () => {
      const { allocationId, conf } = await allocation();
      await q(`UPDATE homeowner_confirmations SET withdrawn_at = now(), withdrawn_recorded_by = 'x' WHERE id = $1`, [conf]);
      expect(await sendHomeownerMatched(db, allocationId)).toEqual({ sent: false, reason: 'homeowner withdrew' });
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('does not send without contact consent or an email address', async () => {
      expect((await sendHomeownerMatched(db, (await allocation({ consent: false })).allocationId)).sent).toBe(false);
      expect((await sendHomeownerMatched(db, (await allocation({ email: null })).allocationId)).sent).toBe(false);
      expect(sendMock).not.toHaveBeenCalled();
    });

    it('sends a separate email per business the homeowner agreed to, each naming only that business', async () => {
      const first = await allocation();
      // A second business on the same lead, with its own confirmation naming it.
      const conf2 = await confirm(first.leadId, otherBuyerId, 'Other Solar Ltd');
      const pkg2 = (await one(`INSERT INTO buyer_packages (buyer_id, amount_paid, leads_included, transaction_reference, paid_at, verified_by)
                               VALUES ($1, 425, 5, 'T-other', now(), 'x') RETURNING id`, [otherBuyerId])).id;
      const second = (await one(`INSERT INTO lead_allocations (lead_id, buyer_id, allocation_type, status, package_id, homeowner_confirmation_id)
                                 VALUES ($1, $2, 'SHARED', 'PURCHASED', $3, $4) RETURNING id`, [first.leadId, otherBuyerId, pkg2, conf2])).id;
      await q(`INSERT INTO deliveries (lead_allocation_id, delivered_at, status) VALUES ($1, now(), 'SENT')`, [second]);
      expect((await sendHomeownerMatched(db, first.allocationId)).sent).toBe(true);
      expect((await sendHomeownerMatched(db, second)).sent).toBe(true);
      const subjects = sendMock.mock.calls.map((c) => c[0].subject);
      expect(subjects[0]).toContain('Example Solar Ltd');
      expect(subjects[0]).not.toContain('Other Solar');
      expect(subjects[1]).toContain('Other Solar Ltd');
      expect(subjects[1]).not.toContain('Example Solar');
    });

    it('records a failure without throwing when the provider refuses or is not configured', async () => {
      sendMock.mockResolvedValueOnce({ data: null, error: { message: 'rejected' } });
      const a = await allocation();
      expect(await sendHomeownerMatched(db, a.allocationId)).toEqual({ sent: false, reason: 'provider refused' });
      expect((await sentRows(a.leadId))[0].status).toBe('FAILED');
      delete process.env.RESEND_API_KEY;
      const b = await allocation();
      expect(await sendHomeownerMatched(db, b.allocationId)).toEqual({ sent: false, reason: 'no email provider configured' });
      expect((await sentRows(b.leadId))[0].status).toBe('FAILED');
    });
  });

  describe('migration', () => {
    it('is additive: the table enforces one email per event and the matched/allocation pairing', async () => {
      const leadId = await newLead();
      await q(`INSERT INTO homeowner_emails (lead_id, email_type, recipient) VALUES ($1, 'HOMEOWNER_ENQUIRY_RECEIVED', 'x@example.test')`, [leadId]);
      await expect(q(`INSERT INTO homeowner_emails (lead_id, email_type, recipient) VALUES ($1, 'HOMEOWNER_ENQUIRY_RECEIVED', 'x@example.test')`, [leadId]))
        .rejects.toThrow(/uq_homeowner_emails_once/);
      await expect(q(`INSERT INTO homeowner_emails (lead_id, email_type, recipient) VALUES ($1, 'HOMEOWNER_MATCHED', 'x@example.test')`, [leadId]))
        .rejects.toThrow(/check/i);
    });
  });
});
