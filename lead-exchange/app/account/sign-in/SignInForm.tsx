'use client';

import { useState } from 'react';
import { apiPath, BASE_PATH } from '../../../lib/basePath';

// Two states. With ?token= (from the email), one button signs in: the token is only used when the
// buyer presses it, so an email scanner opening the link can't use it up. Without a token, the
// buyer enters their email to get a link. The message after requesting a link is the same whether
// or not the email has an account.
export default function SignInForm({ token, signedOut }: { token: string | null; signedOut: boolean }) {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(signedOut ? 'You have been signed out.' : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function requestLink(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setMessage(null);
    try {
      const res = await fetch(apiPath('/api/buyer/sign-in/request'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'Something went wrong. Please try again.');
      setMessage(d.message);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }

  async function useLink() {
    setBusy(true); setError(null);
    try {
      const res = await fetch(apiPath('/api/buyer/sign-in/verify'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? 'Sign-in failed.');
      window.location.href = `${BASE_PATH}/account`;
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  }

  if (token) {
    return (
      <>
        <h1 style={{ fontSize: '1.8rem', margin: '8px 0 16px' }}>Sign in to your account</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <a className="btn" href={`${BASE_PATH}/account/sign-in`}>Get a new link</a>
          </>
        ) : (
          <button type="button" className="btn btn-bronze" onClick={useLink} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        )}
      </>
    );
  }

  return (
    <>
      <h1 style={{ fontSize: '1.8rem', margin: '8px 0 8px' }}>Sign in to your account</h1>
      <p style={{ marginTop: 0 }}>Enter the email Halo has set up for you and we'll send a one-time sign-in link. No password needed.</p>
      {message && <p role="status" className="disclaimer-box">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <form onSubmit={requestLink} className="form-card">
        <div className="form-row">
          <label htmlFor="buyer-email">Email</label>
          <input id="buyer-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <button className="btn btn-bronze" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button>
      </form>
      <p className="form-note" style={{ marginTop: 20, textAlign: 'left' }}>Not a buyer yet? <a href={`${BASE_PATH}/become-a-buyer`}>Find out how to join</a>.</p>
    </>
  );
}
