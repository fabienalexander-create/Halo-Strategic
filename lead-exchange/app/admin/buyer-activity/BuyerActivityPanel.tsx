'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiPath } from '../../../lib/basePath';

interface Row {
  id: number; company_name: string; reference: string; status: string; dashboard_offers_on: boolean;
  credits_remaining: number; unlocks_30d: number; last_unlock_at: string | null; open_offers: number; open_reports: number;
  users: Array<{ email: string; name: string; disabled_at: string | null; last_sign_in_at: string | null }>;
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const cell: React.CSSProperties = { padding: '8px 10px', borderTop: '1px solid var(--border)', verticalAlign: 'top' };

// Stage 5: how each buyer is using the dashboard. Read only; to disable a user use Buyer Dashboard
// Access, to switch offers on or off use Dashboard Offers, to decide a report use Credits.
export default function BuyerActivityPanel() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(apiPath('/api/admin/buyer-activity'), { cache: 'no-store' })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error ?? 'Failed to load.'); setRows(d.buyers); })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!rows) return <p>Loading…</p>;
  return (
    <div>
      <p className="form-note" style={{ textAlign: 'left' }}>
        Active and suspended buyers. Change things from <Link href="/admin/buyer-users">Buyer Dashboard Access</Link> (users),{' '}
        <Link href="/admin/credit-offers">Dashboard Offers</Link> (offers) and <Link href="/admin/credits">Credits</Link> (packages and reports).
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th style={cell}>Buyer</th><th style={cell}>Dashboard users</th><th style={cell}>Offers</th>
              <th style={cell}>Credits left</th><th style={cell}>Unlocks (30 days)</th><th style={cell}>Last unlock</th>
              <th style={cell}>Open offers</th><th style={cell}>Open reports</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td style={cell}><strong>{b.company_name}</strong><div className="form-note" style={{ margin: 0 }}>{b.reference}{b.status !== 'ACTIVE' ? ` · ${b.status}` : ''}</div></td>
                <td style={cell}>
                  {b.users.length === 0 ? <span className="form-note">None yet</span> : b.users.map((u) => (
                    <div key={u.email} style={{ marginBottom: 4, wordBreak: 'break-all' }}>
                      {u.email}{u.disabled_at ? ' (disabled)' : ''}
                      <div className="form-note" style={{ margin: 0 }}>Last sign-in: {fmt(u.last_sign_in_at)}</div>
                    </div>
                  ))}
                </td>
                <td style={cell}>{b.dashboard_offers_on ? 'On' : 'Off'}</td>
                <td style={cell}>{b.credits_remaining}</td>
                <td style={cell}>{b.unlocks_30d}</td>
                <td style={cell}>{b.last_unlock_at ? fmt(b.last_unlock_at) : '—'}</td>
                <td style={cell}>{b.open_offers}</td>
                <td style={cell}>{b.open_reports > 0 ? <Link href="/admin/credits"><strong>{b.open_reports}</strong></Link> : 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
