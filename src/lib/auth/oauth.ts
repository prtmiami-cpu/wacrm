// ============================================================
// OAuth sign-in helpers (Google) — pure, unit-testable.
//
// Google sign-in goes through Supabase's PKCE flow and lands on
// /auth/callback, which already exchanges `?code=` for a session and
// redirects to a validated `next` path. A first-time Google user is
// bootstrapped by the same handle_new_user trigger as an e-mail
// signup, so they get their own account and 14-day trial.
// ============================================================

/** Google button shows only when the deploy opted in, so a Supabase
 *  project without the provider configured never shows a dead button. */
export function isGoogleAuthEnabled(
  flag: string | undefined = process.env.NEXT_PUBLIC_AUTH_GOOGLE_ENABLED,
): boolean {
  return flag === 'true';
}

/** Where Supabase should send the browser back after Google. */
export function oauthRedirectUrl(origin: string, inviteToken?: string | null): string {
  const next = inviteToken
    ? `/join/${encodeURIComponent(inviteToken)}`
    : '/dashboard';
  const url = new URL('/auth/callback', origin);
  url.searchParams.set('next', next);
  return url.toString();
}
