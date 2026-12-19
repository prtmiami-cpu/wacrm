import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/billing/admin-client";
import { centsToValue, getPlan, isBillingMethod } from "@/lib/billing/plans";
import { normalizeTaxId } from "@/lib/billing/tax-id";
import {
  AsaasApiError,
  AsaasNotConfiguredError,
  asaasConfigFromEnv,
  createAsaasClient,
  todayInBrazil,
} from "@/lib/billing/asaas";

const t = getT("Api");

/**
 * POST /api/billing/checkout  { planId, method, taxId }
 *
 * Admin+ only. Creates (or reuses) the account's Asaas customer and
 * subscription and returns the hosted invoice URL where the first
 * charge is paid by Pix or card. Plan changes update the existing
 * subscription instead of opening a second one. Access only changes
 * when the webhook confirms the payment.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(`billing:checkout:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const plan = getPlan(body?.planId);
    const method = body?.method;
    const taxId = normalizeTaxId(body?.taxId);
    if (!plan || !isBillingMethod(method)) {
      return NextResponse.json({ error: t("billing.invalidPlan") }, { status: 400 });
    }
    if (!taxId) {
      return NextResponse.json({ error: t("billing.invalidTaxId") }, { status: 400 });
    }

    let asaas;
    try {
      asaas = createAsaasClient(asaasConfigFromEnv());
    } catch (err) {
      if (err instanceof AsaasNotConfiguredError) {
        return NextResponse.json({ error: t("billing.notConfigured") }, { status: 503 });
      }
      throw err;
    }

    const admin = supabaseAdmin();
    const { data: account, error: loadErr } = await admin
      .from("accounts")
      .select("id, name, plan_status, asaas_customer_id, asaas_subscription_id")
      .eq("id", ctx.accountId)
      .maybeSingle();
    if (loadErr || !account) {
      console.error("[POST /api/billing/checkout] account load failed:", loadErr);
      return NextResponse.json({ error: t("billing.failed") }, { status: 500 });
    }

    try {
      let customerId: string | null = account.asaas_customer_id;
      if (customerId) {
        await asaas.updateCustomer(customerId, { cpfCnpj: taxId });
      } else {
        const customer = await asaas.createCustomer({
          name: account.name,
          cpfCnpj: taxId,
          externalReference: account.id,
        });
        customerId = customer.id;
        const { error } = await admin
          .from("accounts")
          .update({ asaas_customer_id: customerId })
          .eq("id", account.id);
        if (error) throw error;
      }

      const description = `Replika CRM — ${plan.id}`;
      const value = centsToValue(plan.priceCents);
      // A canceled subscription can't be reactivated on Asaas: open a new one.
      let subscriptionId: string | null =
        account.plan_status === "canceled" ? null : account.asaas_subscription_id;
      if (subscriptionId) {
        await asaas.updateSubscription(subscriptionId, { billingType: method, value, description });
      } else {
        const sub = await asaas.createSubscription({
          customer: customerId,
          billingType: method,
          value,
          nextDueDate: todayInBrazil(),
          description,
          externalReference: account.id,
        });
        subscriptionId = sub.id;
      }

      const { error: saveErr } = await admin
        .from("accounts")
        .update({
          plan_id: plan.id,
          billing_method: method,
          asaas_subscription_id: subscriptionId,
        })
        .eq("id", account.id);
      if (saveErr) throw saveErr;

      const pending = await asaas.listSubscriptionPayments(subscriptionId, "PENDING");
      const invoiceUrl = pending.find((p) => p.invoiceUrl)?.invoiceUrl ?? null;

      return NextResponse.json({ ok: true, planId: plan.id, method, invoiceUrl });
    } catch (err) {
      if (err instanceof AsaasApiError) {
        console.error("[POST /api/billing/checkout] Asaas error:", err.status, err.details);
        return NextResponse.json({ error: t("billing.providerFailed") }, { status: 502 });
      }
      console.error("[POST /api/billing/checkout] failed:", err);
      return NextResponse.json({ error: t("billing.failed") }, { status: 500 });
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}
