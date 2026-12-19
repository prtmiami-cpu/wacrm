"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { isGoogleAuthEnabled, oauthRedirectUrl } from "@/lib/auth/oauth";

/**
 * "Continue with Google" + an "or" divider, shown above the e-mail
 * form on /login and /signup. Renders nothing unless the deploy set
 * NEXT_PUBLIC_AUTH_GOOGLE_ENABLED=true (the Google provider must also
 * be enabled in Supabase → Authentication → Providers).
 */
export function GoogleSignInButton({ inviteToken }: { inviteToken?: string | null }) {
  const t = useTranslations("AuthGoogle");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isGoogleAuthEnabled()) return null;

  const handleClick = async () => {
    setError(null);
    setLoading(true);
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: oauthRedirectUrl(window.location.origin, inviteToken) },
    });
    // On success the browser is already navigating to Google.
    if (error) {
      setError(error.message);
      setLoading(false);
    }
  };

  return (
    <div className="mb-4 flex flex-col gap-4">
      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          {error}
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={loading}
        onClick={handleClick}
        className="h-10 w-full"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="mr-2 h-4 w-4">
          <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z" />
          <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z" />
          <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.7V6.6H1.4a12 12 0 0 0 0 10.9l4-3.1z" />
          <path fill="#EA4335" d="M12 4.8c1.7 0 3.3.6 4.5 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
        </svg>
        {loading ? t("redirecting") : t("continue")}
      </Button>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        {t("or")}
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
