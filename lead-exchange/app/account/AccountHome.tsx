'use client';

import { useEffect, useState } from 'react';
import { apiPath, BASE_PATH } from '../../lib/basePath';

// Stage 1 (2026-12-03): shows who is signed in, for which business, and a sign-out button.
// Offers, credits and leads arrive in later, separately approved stages.

interface Me { user: { email: string; full_name: string }; buyer: { company_name: string; reference: string } }

export default function AccountHome() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(apiPath('/api/buyer/me'), { cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 401) { window.location.href = `${BASE_PATH}/account/sign-in`; return; }
        const d = await r.json();
        if (!r.ok) throw new Error(d.error ?? 'Could not load your account.');
        setMe(d);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  async function signOut() {
    setBusy(true);
    try { await fetch(apiPath('/api/buyer/sign-out'), { method: 'POST' }); } finally {
      window.location.href = `${BASE_PATH}/account/sign-in?signed_out=1`;
    }
  }

  if (error) return <p role="alert">{error}</p>;
  if (!me) return <p>Loading…</p>;
  return (
    <>
      <h1 style={{ fontSize: '1.8rem', margin: '8px 0 6px' }}>{me.buyer.company_name}</h1>
      <p style={{ marginTop: 0 }}>Signed in as {me.user.full_name} ({me.user.email})</p>
      <div className="disclaimer-box" style={{ margin: '24px 0' }}>
        Your lead offers, credit balance and lead history will appear here soon. Until then, Halo will keep
        sending offers and leads by email as usual.
      </div>
      <p className="form-note" style={{ textAlign: 'left' }}>Account reference: {me.buyer.reference}</p>
      <button type="button" className="btn" onClick={signOut} disabled={busy}>Sign out</button>
    </>
  );
}
