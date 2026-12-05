'use client';

import { useEffect, useState } from 'react';
import { apiPath, BASE_PATH } from '../../lib/basePath';

// Buyer dashboard. Stage 1: who is signed in. Stage 2 (2026-12-03, read-only): credit balance,
// unlocked leads and transaction history. Stage 3 (prepared 2026-12-03): open offers, which the
// buyer can unlock with one credit or decline. Unlocking and declining are the only actions here.

interface Me { user: { email: string; full_name: string }; buyer: { company_name: string; reference: string } }
interface Pkg {
  id: number; lead_type: string; leads_included: number; credits_remaining: number; credits_restored: number; credits_refunded: number;
  amount_paid: number | null; currency: string; verified_at: string; expires_at: string | null; status: string;
  refund_due_amount: number | null; recorded_before_dashboard: boolean;
}
interface Balance { totals: { verified_enquiry_credits: number; booked_appointment_credits: number }; packages: Pkg[] }
interface Lead {
  reference: string; service: string; lead_type: string; property_type: string; work_required: string; unlocked_at: string;
  paid_with: string; price: number | null; agreement_withdrawn_at: string | null;
  homeowner: { name: string; phone: string; email: string; postcode: string } | null;
  appointment: { at: string; kind: string; status: string } | null;
  problem_report: { status: string; resolution: string | null; reported_at: string } | null;
  report_closes_at: string;
}
interface Offer { id: number; reference: string; service: string; area: string; property_type: string; work_required: string; cost: string; expires_at: string }
interface Txn { at: string; kind: string; package_id: number | null; lead_reference: string | null; credits: number | null; amount: number | null; currency: string; reference: string | null }

const money = (n: number | null, currency = 'GBP') =>
  n === null ? '' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP' }).format(n);
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const when = (d: string) => new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const LEAD_TYPE: Record<string, string> = { VERIFIED_ENQUIRY: 'Enquiry', BOOKED_APPOINTMENT: 'Booked appointment' };
const PKG_STATUS: Record<string, string> = { ACTIVE: 'Active', USED_UP: 'Used up', REFUND_DUE: 'Expired, refund due' };
const TXN: Record<string, string> = {
  PACKAGE_PURCHASED: 'Credit package bought',
  CREDITS_USED_BEFORE_RECORDING: 'Credits used before this account',
  CREDIT_SPENT: 'Credit used on a lead',
  CREDIT_RESTORED: 'Credit restored after a report',
  CREDITS_REFUNDED: 'Unused credits refunded',
  LEAD_PAYMENT: 'Lead paid for',
  LEAD_PAYMENT_REFUNDED: 'Lead payment refunded',
};
const REPORT: Record<string, string> = { PENDING_ADMIN_REVIEW: 'Being reviewed', APPROVED: 'Approved', APPROVED_REPLACED: 'Approved, replaced', DENIED: 'Not approved' };
const RESOLUTION: Record<string, string> = { CREDIT_RESTORED: 'credit restored', REPLACEMENT_SUPPLIED: 'replacement supplied', REFUNDED: 'refunded' };

async function load<T>(path: string): Promise<T | 'signed-out'> {
  const r = await fetch(apiPath(path), { cache: 'no-store' });
  if (r.status === 401) return 'signed-out';
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? 'Could not load your account.');
  return d as T;
}

const card: React.CSSProperties = { border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', background: 'var(--surface)', padding: 18 };
const h2: React.CSSProperties = { fontSize: '1.25rem', margin: '36px 0 12px' };
const label: React.CSSProperties = { fontSize: '0.78rem', color: 'var(--slate)', textTransform: 'uppercase', letterSpacing: '0.06em' };

const REASONS: Array<[string, string]> = [
  ['INVALID_CONTACT', 'Phone number or email is wrong'],
  ['INCORRECT_INDIVIDUAL', 'The person says they did not make the enquiry'],
  ['UNREACHABLE_DOCUMENTED', "Can't reach them despite several attempts"],
  ['NO_GENUINE_INTEREST', 'They are not actually interested'],
  ['INCORRECT_SERVICE', 'They want a different service'],
  ['DUPLICATE', "I've already had this enquiry"],
  ['INACCURATE_DETAILS', 'The details are inaccurate'],
  ['OTHER', 'Something else'],
];

// Stage 4: report a problem with an unlocked lead. Fabien reviews every report; nothing is
// restored or refunded automatically. Reports close five days after delivery.
function ReportProblem({ lead, onDone }: { lead: Lead; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (done) return <p role="status" className="form-note" style={{ textAlign: 'left', marginTop: 8 }}>Thanks, we've got your report and will review it. You'll get an email with the outcome.</p>;
  if (!open) {
    return (
      <p style={{ margin: '8px 0 0' }}>
        <button type="button" className="btn" onClick={() => setOpen(true)}>Report a problem</button>
        <span className="form-note" style={{ marginLeft: 8 }}>until {day(lead.report_closes_at)}</span>
      </p>
    );
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await fetch(apiPath('/api/buyer/leads/report'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: lead.reference, reason_code: reason, description }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? 'Could not send your report.');
      setDone(true);
      await onDone();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 8, marginTop: 10, maxWidth: 520 }}>
      <label>What's wrong?
        <select value={reason} onChange={(e) => setReason(e.target.value)} required>
          <option value="">Choose a reason</option>
          {REASONS.map(([code, text]) => <option key={code} value={code}>{text}</option>)}
        </select>
      </label>
      <label>What happened? Include when and how you tried to reach them.
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} required minLength={10} maxLength={2000} rows={4} />
      </label>
      {lead.lead_type === 'BOOKED_APPOINTMENT' && (
        <p className="form-note" style={{ textAlign: 'left', margin: 0 }}>If the homeowner didn't attend or cancelled the appointment, reply to your appointment email within 48 hours instead, so we can confirm it with them.</p>
      )}
      {error && <p role="alert" style={{ color: '#9b1c1c', margin: 0 }}>{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="btn btn-bronze" disabled={busy || !reason || description.trim().length < 10}>{busy ? 'Sending…' : 'Send report'}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <p className="form-note" style={{ textAlign: 'left', margin: 0 }}>We review every report under the Lead Replacement Policy and email you the outcome.</p>
    </form>
  );
}

export default function AccountHome() {
  const [me, setMe] = useState<Me | null>(null);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [txns, setTxns] = useState<Txn[] | null>(null);
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [acting, setActing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadAll() {
    try {
      const [m, b, l, t, o] = await Promise.all([
        load<Me>('/api/buyer/me'), load<Balance>('/api/buyer/balance'),
        load<{ leads: Lead[] }>('/api/buyer/leads'), load<{ transactions: Txn[] }>('/api/buyer/transactions'),
        load<{ offers: Offer[] }>('/api/buyer/offers'),
      ]);
      if ([m, b, l, t, o].includes('signed-out')) { window.location.href = `${BASE_PATH}/account/sign-in`; return; }
      setMe(m as Me); setBalance(b as Balance); setLeads((l as { leads: Lead[] }).leads); setTxns((t as { transactions: Txn[] }).transactions);
      setOffers((o as { offers: Offer[] }).offers);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => { loadAll(); }, []);

  async function act(offer: Offer, action: 'unlock' | 'decline') {
    if (action === 'unlock' && !window.confirm(`Unlock ${offer.reference} for 1 credit? You'll see the homeowner's details straight away.`)) return;
    setActing(offer.id); setNotice(null);
    try {
      const r = await fetch(apiPath(`/api/buyer/offers/${offer.id}/${action}`), { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) { window.location.href = `${BASE_PATH}/account/sign-in`; return; }
      setNotice(r.ok ? (action === 'unlock' ? `Unlocked ${offer.reference}. The details are under Your leads, and we've emailed them too.` : `Declined ${offer.reference}.`) : (d.error ?? 'Something went wrong. Nothing was spent.'));
      await loadAll();
    } finally { setActing(null); }
  }

  async function signOut() {
    setBusy(true);
    try { await fetch(apiPath('/api/buyer/sign-out'), { method: 'POST' }); } finally {
      window.location.href = `${BASE_PATH}/account/sign-in?signed_out=1`;
    }
  }

  if (error) return <p role="alert">{error}</p>;
  if (!me || !balance || !leads || !txns || !offers) return <p>Loading…</p>;
  const hasAppointmentCredits = balance.packages.some((p) => p.lead_type === 'BOOKED_APPOINTMENT');

  return (
    <>
      <h1 style={{ fontSize: '1.8rem', margin: '8px 0 6px' }}>{me.buyer.company_name}</h1>
      <p style={{ marginTop: 0, overflowWrap: 'anywhere' }}>Signed in as {me.user.full_name} ({me.user.email})</p>

      {notice && <p role="status" className="disclaimer-box" style={{ margin: '20px 0 0' }}>{notice}</p>}

      <h2 style={h2}>Offers</h2>
      {offers.length === 0 ? (
        <p className="form-note" style={{ textAlign: 'left' }}>No open offers. When Halo offers you a lead, a preview appears here for 24 hours.</p>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {offers.map((o) => (
            <div key={o.id} style={card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>{o.service} enquiry, {o.area}</strong>
                <span className="form-note" style={{ margin: 0 }}>{o.reference}</span>
              </div>
              <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', margin: '12px 0 0' }}>
                <dt style={label}>Property</dt><dd style={{ margin: 0 }}>{o.property_type}</dd>
                <dt style={label}>Work</dt><dd style={{ margin: 0 }}>{o.work_required}</dd>
                <dt style={label}>Cost</dt><dd style={{ margin: 0 }}>{o.cost}</dd>
                <dt style={label}>Open until</dt><dd style={{ margin: 0 }}>{when(o.expires_at)}</dd>
              </dl>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
                <button type="button" className="btn btn-bronze" disabled={acting !== null || balance.totals.verified_enquiry_credits < 1} onClick={() => act(o, 'unlock')}>
                  {acting === o.id ? 'Working…' : 'Unlock for 1 credit'}
                </button>
                <button type="button" className="btn" disabled={acting !== null} onClick={() => act(o, 'decline')}>Not for us</button>
              </div>
              {balance.totals.verified_enquiry_credits < 1 && <p className="form-note" style={{ textAlign: 'left' }}>You have no enquiry credits left. Reply to any Halo email to buy more.</p>}
            </div>
          ))}
        </div>
      )}

      <h2 style={h2}>Credits</h2>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <div style={card}>
          <div style={label}>Enquiry credits available</div>
          <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--navy-deep)' }}>{balance.totals.verified_enquiry_credits}</div>
        </div>
        {hasAppointmentCredits && (
          <div style={card}>
            <div style={label}>Appointment credits available</div>
            <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--navy-deep)' }}>{balance.totals.booked_appointment_credits}</div>
          </div>
        )}
      </div>
      {balance.packages.length === 0 ? (
        <p className="form-note" style={{ textAlign: 'left' }}>You have no credit packages. Leads you pay for one at a time appear under Your leads.</p>
      ) : (
        <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
          {balance.packages.map((p) => (
            <div key={p.id} style={{ ...card, padding: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>{p.leads_included} {LEAD_TYPE[p.lead_type]?.toLowerCase() ?? ''} credits, {money(p.amount_paid, p.currency)}</strong>
                <span>{PKG_STATUS[p.status] ?? p.status}</span>
              </div>
              <div className="form-note" style={{ textAlign: 'left', marginTop: 6 }}>
                {p.credits_remaining} left · bought {day(p.verified_at)} · {p.expires_at ? `credits expire ${day(p.expires_at)}` : 'no expiry'}
                {p.credits_restored > 0 ? ` · ${p.credits_restored} restored` : ''}
                {p.credits_refunded > 0 ? ` · ${p.credits_refunded} refunded` : ''}
                {p.refund_due_amount !== null ? ` · refund due ${money(p.refund_due_amount, p.currency)}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 style={h2}>Your leads</h2>
      {leads.length === 0 ? (
        <p className="form-note" style={{ textAlign: 'left' }}>No leads yet. When Halo releases a lead to you, its full details appear here as well as by email.</p>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {leads.map((l) => (
            <div key={l.reference} style={card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong>{l.service} {LEAD_TYPE[l.lead_type]?.toLowerCase() ?? 'lead'}</strong>
                <span className="form-note" style={{ margin: 0 }}>{l.reference}</span>
              </div>
              {l.homeowner ? (
                <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 14px', margin: '12px 0 0' }}>
                  <dt style={label}>Homeowner</dt><dd style={{ margin: 0 }}>{l.homeowner.name}</dd>
                  <dt style={label}>Phone</dt><dd style={{ margin: 0 }}>{l.homeowner.phone ? <a href={`tel:${l.homeowner.phone}`}>{l.homeowner.phone}</a> : '—'}</dd>
                  <dt style={label}>Email</dt><dd style={{ margin: 0, wordBreak: 'break-all' }}>{l.homeowner.email ? <a href={`mailto:${l.homeowner.email}`}>{l.homeowner.email}</a> : '—'}</dd>
                  <dt style={label}>Postcode</dt><dd style={{ margin: 0 }}>{l.homeowner.postcode}</dd>
                  <dt style={label}>Property</dt><dd style={{ margin: 0 }}>{l.property_type}</dd>
                  <dt style={label}>Work</dt><dd style={{ margin: 0 }}>{l.work_required}</dd>
                  {l.appointment && (<><dt style={label}>Appointment</dt><dd style={{ margin: 0 }}>{when(l.appointment.at)}</dd></>)}
                </dl>
              ) : (
                <p style={{ margin: '12px 0 0' }}>The homeowner withdrew their agreement on {day(l.agreement_withdrawn_at)}, so their details are no longer shown. Please don't contact them.</p>
              )}
              <div className="form-note" style={{ textAlign: 'left', marginTop: 10 }}>
                Unlocked {day(l.unlocked_at)} · {l.paid_with === 'payment' ? `paid ${money(l.price)}` : l.paid_with === 'credit' ? 'paid with 1 credit' : 'free replacement'}
                {l.problem_report ? ` · problem reported ${day(l.problem_report.reported_at)}: ${REPORT[l.problem_report.status] ?? l.problem_report.status}${l.problem_report.resolution ? `, ${RESOLUTION[l.problem_report.resolution] ?? l.problem_report.resolution}` : ''}` : ''}
              </div>
              {!l.problem_report && new Date(l.report_closes_at).getTime() > Date.now() && (
                <ReportProblem lead={l} onDone={async () => {
                  const r = await load<{ leads: Lead[] }>('/api/buyer/leads');
                  if (r !== 'signed-out') setLeads(r.leads);
                }} />
              )}
            </div>
          ))}
        </div>
      )}

      <h2 style={h2}>History</h2>
      {txns.length === 0 ? (
        <p className="form-note" style={{ textAlign: 'left' }}>Nothing yet.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
            <thead><tr style={{ textAlign: 'left' }}><th style={{ padding: '6px 8px 6px 0' }}>Date</th><th style={{ padding: 6 }}>What</th><th style={{ padding: 6, textAlign: 'right' }}>Credits</th><th style={{ padding: 6, textAlign: 'right' }}>Amount</th></tr></thead>
            <tbody>
              {txns.map((t, i) => (
                <tr key={i} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: '8px 8px 8px 0', whiteSpace: 'nowrap' }}>{day(t.at)}</td>
                  <td style={{ padding: 8 }}>{TXN[t.kind] ?? t.kind}{t.lead_reference ? ` (${t.lead_reference})` : ''}</td>
                  <td style={{ padding: 8, textAlign: 'right', whiteSpace: 'nowrap' }}>{t.credits === null ? '' : t.credits > 0 ? `+${t.credits}` : String(t.credits)}</td>
                  <td style={{ padding: 8, textAlign: 'right', whiteSpace: 'nowrap' }}>{money(t.amount, t.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="disclaimer-box" style={{ margin: '32px 0 20px' }}>
        Some offers may still come by email, and you accept those as you do now. If anything here looks wrong, reply to any Halo email and we&apos;ll check it.
      </div>
      <p className="form-note" style={{ textAlign: 'left' }}>Account reference: {me.buyer.reference}</p>
      <button type="button" className="btn" onClick={signOut} disabled={busy}>Sign out</button>
    </>
  );
}
