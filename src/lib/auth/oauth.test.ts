import { describe, expect, it } from 'vitest';
import { isGoogleAuthEnabled, oauthRedirectUrl } from './oauth';
import { safeNextPath } from './callback';

describe('oauthRedirectUrl', () => {
  it('returns to the dashboard by default', () => {
    const url = new URL(oauthRedirectUrl('https://crm.example.com'));
    expect(url.origin).toBe('https://crm.example.com');
    expect(url.pathname).toBe('/auth/callback');
    expect(url.searchParams.get('next')).toBe('/dashboard');
  });

  it('returns to the invite page when signing in from an invite', () => {
    const url = new URL(oauthRedirectUrl('https://crm.example.com', 'abc/../x?y'));
    const next = url.searchParams.get('next');
    expect(next).toBe('/join/abc%2F..%2Fx%3Fy');
    // The callback must accept it unchanged.
    expect(safeNextPath(next)).toBe(next);
  });
});

describe('isGoogleAuthEnabled', () => {
  it('is on only for the literal "true"', () => {
    expect(isGoogleAuthEnabled('true')).toBe(true);
    expect(isGoogleAuthEnabled('1')).toBe(false);
    expect(isGoogleAuthEnabled(undefined)).toBe(false);
  });
});
