"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { accountAccess, type AccountAccess } from "@/lib/billing/access";

/**
 * Banner above every dashboard page with the account's trial or
 * billing state (migration 070). Shows nothing for an active plan,
 * or when the columns don't exist yet on an older database.
 */
export function TrialBanner() {
  const { account } = useAuth();
  const t = useTranslations("TrialBanner");
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const accountId = account?.id ?? null;

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    createClient()
      .from("accounts")
      .select("plan_status, trial_ends_at, past_due_since")
      .eq("id", accountId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error || !data) return;
        setAccess(accountAccess(data));
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!access || (access.mode === "full" && access.reason === "active")) {
    return null;
  }

  const readOnly = access.mode === "read_only";
  const text =
    access.mode === "full"
      ? access.reason === "trial"
        ? t("trialDaysLeft", { days: access.trialDaysLeft })
        : t("graceDaysLeft", { days: access.graceDaysLeft })
      : t(access.reason);

  return (
    <div
      role="status"
      className={
        readOnly
          ? "mb-4 rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400"
          : "mb-4 rounded-lg border border-primary/20 bg-primary/10 px-4 py-3 text-sm text-primary"
      }
    >
      {text}{" "}
      <Link href="/billing" className="font-medium underline underline-offset-2">
        {t("subscribe")}
      </Link>
    </div>
  );
}
