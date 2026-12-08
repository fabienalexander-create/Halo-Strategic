import { describe, expect, it } from 'vitest';
import { trackingAllowedOn } from './analytics';

describe('where Google Tag Manager may load', () => {
  it('allows the public pages', () => {
    for (const p of ['/', '/roofing', '/solar-battery/request-a-quote', '/become-a-buyer/apply', '/insights/x', '/contact']) {
      expect(trackingAllowedOn(p, '')).toBe(true);
    }
    expect(trackingAllowedOn('/roofing', '?utm_source=google')).toBe(true);
  });
  it('never loads on account or admin pages, or on any address carrying a token', () => {
    for (const p of ['/account', '/account/sign-in', '/admin', '/admin/credits']) expect(trackingAllowedOn(p, '')).toBe(false);
    expect(trackingAllowedOn('/account/sign-in', '?token=abc')).toBe(false);
    expect(trackingAllowedOn('/spray-foam-removal/complete', '?token=abc')).toBe(false);
    expect(trackingAllowedOn('/become-a-buyer/unsubscribe', '?utm_source=x&token=abc')).toBe(false);
    expect(trackingAllowedOn('/accounts-explained', '')).toBe(true); // only the account area itself
  });
});
