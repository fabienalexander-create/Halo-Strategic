'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { CONSENT_KEY, GTM_ID, pushEvent, trackingAllowedOn } from '../../lib/analytics';

type GtmWindow = Window & { __gtmLoaded?: boolean; dataLayer?: Record<string, unknown>[] };

function readConsent(): string | null {
  try { return localStorage.getItem(CONSENT_KEY); } catch { return null; }
}
function saveConsent(v: 'granted' | 'denied') {
  try { localStorage.setItem(CONSENT_KEY, v); } catch { /* private mode: ask again next time */ }
}
function loadGtm() {
  const w = window as GtmWindow;
  if (w.__gtmLoaded) return;
  w.__gtmLoaded = true;
  w.dataLayer = w.dataLayer || [];
  w.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`;
  document.head.appendChild(s);
}
function contactMethod(href: string): string | null {
  if (/^tel:/i.test(href)) return 'phone';
  if (/^mailto:/i.test(href)) return 'email';
  if (/^https?:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(href)) return 'whatsapp';
  if (/^https?:\/\/(calendar\.app\.google|calendar\.google\.com)\//i.test(href)) return 'booking';
  return null;
}

// Same banner, wording and behaviour as the main site. Shown only on pages where tracking may run,
// and only until the visitor chooses.
export default function CookieConsentGtm() {
  const pathname = usePathname() ?? '/';
  const [showBanner, setShowBanner] = useState(false);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    const ok = trackingAllowedOn(pathname, window.location.search);
    setAllowed(ok);
    if (!ok) { setShowBanner(false); return; }
    const c = readConsent();
    if (c === 'granted') loadGtm();
    setShowBanner(c !== 'granted' && c !== 'denied');
  }, [pathname]);

  // Phone, email, WhatsApp and booking taps, same event as the main site. Pushed to the dataLayer,
  // which only reaches Google once GTM has loaded with consent.
  useEffect(() => {
    if (!allowed) return;
    function onClick(e: MouseEvent) {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') ?? '';
      const method = contactMethod(href);
      if (!method) return;
      pushEvent({
        event: 'contact_click', contact_method: method,
        contact_target: method === 'phone' ? href.replace(/^tel:/i, '') : method === 'email' ? href.replace(/^mailto:/i, '').split('?')[0] : href.split('?')[0],
        page_path: window.location.pathname,
      });
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [allowed]);

  if (!showBanner) return null;
  return (
    <div role="dialog" aria-label="Cookie consent" style={{
      position: 'fixed', left: 16, right: 16, bottom: 16, zIndex: 9999, maxWidth: 620, margin: '0 auto',
      background: 'var(--navy-deep, #101A30)', color: '#fff', border: '1px solid rgba(216,190,143,0.35)', borderRadius: 10,
      padding: '18px 20px', boxShadow: '0 12px 32px rgba(0,0,0,0.3)', fontSize: 14, lineHeight: 1.55,
    }}>
      <p style={{ margin: '0 0 12px', color: '#fff' }}>
        We use cookies that are essential for the site to work, and, with your consent, analytics and advertising cookies (Google Analytics and the Meta Pixel) to understand how it&rsquo;s used and to measure our adverts.
        See our <a href="/cookie-policy" style={{ color: '#D8BE8F', textDecoration: 'underline' }}>Cookie Policy</a>.
      </p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => { saveConsent('granted'); loadGtm(); setShowBanner(false); }}
          style={{ background: '#B08D57', color: '#101A30', border: 'none', padding: '9px 18px', borderRadius: 6, fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>
          Accept
        </button>
        <button type="button" onClick={() => { saveConsent('denied'); setShowBanner(false); }}
          style={{ background: 'transparent', color: '#fff', border: '1px solid rgba(255,255,255,0.45)', padding: '9px 18px', borderRadius: 6, fontSize: 14, cursor: 'pointer' }}>
          Reject non-essential
        </button>
      </div>
    </div>
  );
}
