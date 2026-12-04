'use client';

import { useEffect, useState } from 'react';
import { apiPath } from '../../../lib/basePath';

// Who can sign in to the buyer dashboard (stage 1, 2026-12-03). Owner adds and disables people.
// Adding someone sends nothing: they request their own sign-in link from the sign-in page.

interface BuyerUser {
  id: number; buyer_id: number; company_name: string; application_status: string; email: string; full_name: string;
  added_by: string; created_at: string; disabled_at: string | null; disabled_by: string | null; last_sign_in_at: string | null;
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');

async function post(path: string, body: unknown) {
  const res = await fetch(apiPath(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Request failed.');
  return data;
}

export default function BuyerUsersPanel() {
  const [users, setUsers] = useState<BuyerUser[] | null>(null);
  const [buyers, setBuyers] = useState<Array<{ id: number; company_name: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buyerId, setBuyerId] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await fetch(apiPath('/api/admin/buyer-users'));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to load.');
      setUsers(data.users);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }
  useEffect(() => {
    load();
    fetch(apiPath('/api/admin/buyers?status=ACTIVE')).then((r) => r.json()).then((d) => setBuyers(d.buyers ?? [])).catch(() => setBuyers([]));
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setMessage(null);
    try {
      await post('/api/admin/buyer-users', { buyer_id: Number(buyerId), email, full_name: name });
      setMessage(`${name} can now sign in at /leads-exchange/account/sign-in with ${email}. Nothing has been emailed to them.`);
      setEmail(''); setName(''); setBuyerId('');
      await load();
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }

  async function disable(u: BuyerUser) {
    if (!window.confirm(`Disable ${u.full_name} (${u.email})? They are signed out straight away.`)) return;
    setError(null); setMessage(null);
    try { await post(`/api/admin/buyer-users/${u.id}/disable`, {}); setMessage(`${u.full_name} has been disabled.`); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }

  async function enable(u: BuyerUser) {
    if (!window.confirm(`Re-enable ${u.full_name} (${u.email})? They will need to sign in again; no old session or link comes back.`)) return;
    setError(null); setMessage(null);
    try { await post(`/api/admin/buyer-users/${u.id}/enable`, {}); setMessage(`${u.full_name} can sign in again. They'll need a fresh sign-in link.`); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }

  function status(u: BuyerUser): string {
    if (u.disabled_at) return `Disabled ${fmt(u.disabled_at)}`;
    if (u.application_status === 'SUSPENDED') return 'Buyer suspended';
    return 'Active';
  }

  return (
    <div>
      <p className="form-note" style={{ textAlign: 'left' }}>People listed here can sign in to the buyer dashboard with a one-time email link. At this stage the dashboard only shows who they are signed in as; it shows no leads and moves no money. Adding, disabling and re-enabling people is owner only. Re-enabling never brings back an old session or sign-in link &mdash; they sign in again, fresh.</p>
      {message && <p role="status" style={{ color: 'var(--navy-deep)' }}>{message}</p>}
      {error && <p role="alert" style={{ color: '#9b1c1c' }}>{error}</p>}

      <form onSubmit={add} style={{ display: 'grid', gap: 8, maxWidth: 460, margin: '0 0 24px', padding: 16, border: '1px solid var(--border)', borderRadius: 8 }}>
        <strong>Give someone access</strong>
        <label>Buyer
          <select value={buyerId} onChange={(e) => setBuyerId(e.target.value)} required>
            <option value="">Select an active buyer</option>
            {buyers.map((b) => <option key={b.id} value={b.id}>{b.company_name}</option>)}
          </select>
        </label>
        <label>Their name <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></label>
        <label>Their email <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <div><button className="btn btn-bronze" type="submit" disabled={busy}>Add user</button></div>
      </form>

      {users === null ? <p>Loading…</p> : users.length === 0 ? <p>No buyer users yet.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
            <thead><tr style={{ textAlign: 'left' }}><th>Buyer</th><th>Name</th><th>Email</th><th>Last sign-in</th><th>Status</th><th /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td>{u.company_name}{u.application_status !== 'ACTIVE' ? ` (${u.application_status})` : ''}</td>
                  <td>{u.full_name}</td>
                  <td>{u.email}</td>
                  <td>{fmt(u.last_sign_in_at)}</td>
                  <td>{status(u)}</td>
                  <td>
                    {u.disabled_at
                      ? <button type="button" className="btn btn-bronze" onClick={() => enable(u)}>Enable</button>
                      : <button type="button" className="btn" onClick={() => disable(u)}>Disable</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
