// Google Tag Manager for the Lead Exchange app (Fabien, 6 Dec 2026). Same container and the same
// cookie consent as the main halostrategic.com pages: nothing loads until the visitor accepts, and
// the choice is shared with the main site (same origin, same localStorage key).
// Never loaded where the address carries a private value: any page with a token in its address
// (sign-in links, the spray foam "complete your enquiry" link, unsubscribe links), and the buyer
// account and admin areas. Events carry no personal details: only which form, never its contents.
export const GTM_ID = 'GTM-T49HRT6J';
export const CONSENT_KEY = 'halo_cookie_consent';

/** pathname is without the /leads-exchange base path (as Next's usePathname returns it). */
export function trackingAllowedOn(pathname: string, search: string): boolean {
  if (/(^|[?&])token=/i.test(search)) return false;
  return !/^\/(account|admin)(\/|$)/.test(pathname);
}

type DataLayerWindow = Window & { dataLayer?: Record<string, unknown>[] };

export function pushEvent(event: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  const w = window as DataLayerWindow;
  w.dataLayer = w.dataLayer || [];
  w.dataLayer.push(event);
}

/** A form was submitted successfully. Only the form's name goes to analytics, never its contents. */
export function trackFormSuccess(formId: string): void {
  pushEvent({ event: 'form_submit_success', form_id: formId, source: 'lead-exchange' });
}
