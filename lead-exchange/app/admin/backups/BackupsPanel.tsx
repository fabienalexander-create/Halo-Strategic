'use client';

import { useEffect, useState } from 'react';
import { apiPath } from '../../../lib/basePath';

interface Backup { id: number; created_at: string; status: string; blob_key: string | null; bytes: number | null; table_counts: Record<string, number>; error_message: string | null }
const fmt = (d: string) => new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const size = (b: number | null) => (b === null ? '' : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

// Owner only. Weekly backups run on Sundays; the newest 8 are kept. Download one now and then and
// keep it somewhere outside Netlify (it contains customer details: store it securely).
export default function BackupsPanel() {
  const [rows, setRows] = useState<Backup[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() {
    const r = await fetch(apiPath('/api/admin/backups'), { cache: 'no-store' });
    const d = await r.json();
    if (!r.ok) { setMsg(d.error ?? 'Failed to load.'); return; }
    setRows(d.backups);
  }
  useEffect(() => { load(); }, []);
  async function runNow() {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(apiPath('/api/admin/backups'), { method: 'POST' });
      const d = await r.json();
      setMsg(r.ok ? 'Backup saved.' : d.error ?? 'Backup failed.');
      await load();
    } finally { setBusy(false); }
  }
  return (
    <div>
      <p className="form-note" style={{ textAlign: 'left' }}>
        A copy of the whole Lead Exchange database is saved every Sunday morning, and the newest 8 are kept, on top of Netlify&rsquo;s
        own snapshot on each deploy. Download one now and then and keep it somewhere secure outside Netlify: it contains customer details.
      </p>
      <p><button className="btn btn-bronze" disabled={busy} onClick={runNow}>{busy ? 'Backing up…' : 'Back up now'}</button></p>
      {msg && <p role="status">{msg}</p>}
      {!rows ? <p>Loading…</p> : rows.length === 0 ? <p>No backups yet.</p> : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.92rem' }}>
          <thead><tr style={{ textAlign: 'left' }}><th style={{ padding: 6 }}>When</th><th style={{ padding: 6 }}>Result</th><th style={{ padding: 6 }}>Size</th><th style={{ padding: 6 }}>Rows</th><th style={{ padding: 6 }} /></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} style={{ borderTop: '1px solid var(--border)' }}>
                <td style={{ padding: 6 }}>{fmt(b.created_at)}</td>
                <td style={{ padding: 6 }}>{b.status === 'OK' ? 'Saved' : `Failed: ${b.error_message ?? ''}`}</td>
                <td style={{ padding: 6 }}>{size(b.bytes)}</td>
                <td style={{ padding: 6 }}>{Object.values(b.table_counts ?? {}).reduce((s, n) => s + n, 0)}</td>
                <td style={{ padding: 6 }}>{b.status === 'OK' && b.blob_key && (
                  <a href={apiPath(`/api/admin/backups/download?key=${encodeURIComponent(b.blob_key)}`)}>Download</a>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
