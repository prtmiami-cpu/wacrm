"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, CreditCard, Loader2, QrCode, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { accountAccess, type AccountAccess } from "@/lib/billing/access";
import { PLANS, type BillingMethod, type PlanId } from "@/lib/billing/plans";
import { normalizeTaxId } from "@/lib/billing/tax-id";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface BillingRow {
  plan_status: string | null;
  trial_ends_at: string | null;
  past_due_since: string | null;
  plan_id: string | null;
  billing_method: string | null;
}

export default function BillingPage() {
  const t = useTranslations("Billing");
  const locale = useLocale();
  const { accountId } = useAuth();
  const canManage = useCan("edit-settings");
  const [row, setRow] = useState<BillingRow | null>(null);
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [planId, setPlanId] = useState<PlanId>("essencial");
  const [method, setMethod] = useState<BillingMethod>("PIX");
  const [taxId, setTaxId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    createClient()
      .from("accounts")
      .select("plan_status, trial_ends_at, past_due_since, plan_id, billing_method")
      .eq("id", accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const r = data as BillingRow;
        setRow(r);
        setAccess(accountAccess(r));
        if (r.plan_id === "essencial" || r.plan_id === "profissional") setPlanId(r.plan_id);
        if (r.billing_method === "PIX" || r.billing_method === "CREDIT_CARD") setMethod(r.billing_method);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const price = (cents: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(cents / 100);

  const statusText = !access
    ? ""
    : access.mode === "full"
      ? access.reason === "trial"
        ? t("status.trial", { days: access.trialDaysLeft })
        : access.reason === "grace"
          ? t("status.grace", { days: access.graceDaysLeft })
          : t("status.active")
      : t(`status.${access.reason}`);

  async function subscribe() {
    if (!normalizeTaxId(taxId)) {
      toast.error(t("invalidTaxId"));
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, method, taxId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? t("failed"));
        return;
      }
      if (json.invoiceUrl) {
        window.location.assign(json.invoiceUrl);
      } else {
        toast.success(t("updated"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      </div>

      {row && (
        <div
          role="status"
          className={cn(
            "rounded-lg border px-4 py-3 text-sm",
            access?.mode === "read_only"
              ? "border-red-500/20 bg-red-500/10 text-red-400"
              : "border-primary/20 bg-primary/10 text-primary",
          )}
        >
          {statusText}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {PLANS.map((plan) => {
          const selected = plan.id === planId;
          const current = row?.plan_id === plan.id && row?.plan_status === "active";
          return (
            <button
              key={plan.id}
              type="button"
              onClick={() => setPlanId(plan.id)}
              aria-pressed={selected}
              className={cn(
                "rounded-xl border bg-card p-5 text-left transition-colors",
                selected ? "border-primary ring-1 ring-primary" : "border-border hover:border-primary/50",
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-lg font-semibold text-foreground">{t(`plans.${plan.id}`)}</span>
                {current && (
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary">
                    {t("currentPlan")}
                  </span>
                )}
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">
                {price(plan.priceCents)}
                <span className="text-sm font-normal text-muted-foreground"> {t("perMonth")}</span>
              </p>
              <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
                <li className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-primary" />
                  {t("seats", { count: plan.seats })}
                </li>
                <li className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  {t("aiIncluded", { count: plan.aiRepliesPerMonth })}
                </li>
              </ul>
            </button>
          );
        })}
      </div>

      {canManage ? (
        <div className="space-y-4 rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("method")}>
            {(["PIX", "CREDIT_CARD"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                variant={method === m ? "default" : "outline"}
                onClick={() => setMethod(m)}
              >
                {m === "PIX" ? <QrCode className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
                {t(m === "PIX" ? "pix" : "card")}
              </Button>
            ))}
          </div>
          <div className="max-w-xs space-y-1">
            <label htmlFor="billing-tax-id" className="text-sm font-medium text-foreground">
              {t("taxId")}
            </label>
            <Input
              id="billing-tax-id"
              inputMode="numeric"
              autoComplete="off"
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
              placeholder="000.000.000-00"
            />
          </div>
          <p className="text-xs text-muted-foreground">{t("hostedNote")}</p>
          <Button onClick={subscribe} disabled={submitting}>
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("subscribe")}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>
      )}
    </div>
  );
}
