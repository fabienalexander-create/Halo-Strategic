'use client';

import { useEffect, useState } from 'react';
import { apiPath } from '../../../lib/basePath';

// Stage 3 (prepared 2026-12-03): offer a verified enquiry to a switched-on buyer, who unlocks it
// with a credit from their dashboard (or declines). The homeowner's agreement to be introduced to
// that business must already be recorded. Pay-per-lead and booked appointments use the allocate
// screen as before.

interface Offer { id: number; reference: string; company_name: string; status: string; reservation_expires_at: string; created_at: string; decided_at: string | null; offered_by: string; accepted_by: string | null }
interface Buyer { id: number; company_name: string; dashboard_unlock_enabled: boolean }

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '');
const STATUS: Record<string, string> = { OFFERED: 'Open', PURCHASED: 'Unlocked', DECLINED: 'Declined', EXPIRED: 'Expired', SUPERSEDED: 'Withdrawn' };

async function post(path: string, body: unknown) {
  const res = await fetch(apiPath(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Request failed.');
  return data;
}

export default function CreditOffersPanel() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [buyers, setBuyers] = useState<Buyer[]>([]);
  const [leadId, setLeadId] = useState('');
  const [buyerId, setBuyerId] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await fetch(apiPath('/api/admin/credit-offers'));
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? 'Failed to load.');
      setOffers(d.offers); setBuyers(d.buyers);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => { load(); }, []);

  async function run(fn: () => Promise<string>) {
    setBusy(true); setError(null); setMessage(null);
    try { setMessage(await fn()); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  const enabled = buyers.filter((b) => b.dashboard_unlock_enabled);
  return (
    <div>
      <p className="form-note" style={{ textAlign: 'left' }}>
        An offer shows the buyer a preview (area, property, work) on their dashboard for 24 hours. If they unlock it, one credit is spent and they get the full details straight away, by email too. If they decline or it runs out, nothing is spent. Owner only.
      </p>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" style={{ color: '#9b1c1c' }}>{error}</p>}

      <h2 style={{ fontSize: '1.15rem', margin: '24px 0 8px' }}>Buyers switched on</h2>
      <div style={{ display: 'grid', gap: 6, maxWidth: 520 }}>
        {buyers.length === 0 && <p>No active buyers.</p>}
        {buyers.map((b) => (
          <label key={b.id} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={b.dashboard_unlock_enabled} disabled={busy}
              onChange={(e) => { const on = e.target.checked; run(async () => { await post('/api/admin/buyer-dashboard-unlock', { buyer_id: b.id, enabled: on }); return `${b.company_name}: dashboard offers switched ${on ? 'on' : 'off'}.`; }); }} />
            {b.company_name}
          </label>
        ))}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await post('/api/admin/credit-offers', { lead_id: Number(leadId), buyer_id: Number(buyerId) }); setLeadId(''); return `Offered to ${r.buyer} until ${fmt(r.expires_at)}. Let them know it's on their dashboard.`; }); }}
        style={{ display: 'grid', gap: 8, maxWidth: 460, margin: '24px 0', padding: 16, border: '1px solid var(--border)', borderRadius: 8 }}>
        <strong>Make an offer</strong>
        <label>Lead ID (the number in HLX-LEAD-…) <input inputMode="numeric" value={leadId} onChange={(e) => setLeadId(e.target.value.replace(/\D/g, ''))} required /></label>
        <label>Buyer
          <select value={buyerId} onChange={(e) => setBuyerId(e.target.value)} required>
            <option value="">Select a switched-on buyer</option>
            {enabled.map((b) => <option key={b.id} value={b.id}>{b.company_name}</option>)}
          </select>
        </label>
        <div><button className="btn btn-bronze" type="submit" disabled={busy}>Offer for 1 credit</button></div>
      </form>

      <h2 style={{ fontSize: '1.15rem', margin: '24px 0 8px' }}>Offers</h2>
      {offers === null ? <p>Loading…</p> : offers.length === 0 ? <p>No offers yet.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
            <thead><tr style={{ textAlign: 'left' }}><th>Lead</th><th>Buyer</th><th>Status</th><th>Offered</th><th>Expires / decided</th><th /></tr></thead>
            <tbody>
              {offers.map((o) => (
                <tr key={o.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td>{o.reference}</td><td>{o.company_name}</td>
                  <td>{STATUS[o.status] ?? o.status}{o.accepted_by ? ` by ${o.accepted_by}` : ''}</td>
                  <td>{fmt(o.created_at)}</td>
                  <td>{o.status === 'OFFERED' ? fmt(o.reservation_expires_at) : fmt(o.decided_at)}</td>
                  <td>{o.status === 'OFFERED' && <button type="button" className="btn" disabled={busy}
                    onClick={() => { if (window.confirm(`Withdraw the offer of ${o.reference} to ${o.company_name}?`)) run(async () => { await post(`/api/admin/credit-offers/${o.id}/withdraw`, {}); return 'Offer withdrawn.'; }); }}>Withdraw</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
