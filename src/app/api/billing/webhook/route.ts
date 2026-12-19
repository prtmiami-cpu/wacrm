import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/billing/admin-client";
import { checkAsaasWebhookAuth } from "@/lib/billing/webhook-auth";
import {
  billingPatchForEvent,
  eventExternalReference,
  eventSubscriptionId,
  parseAsaasEvent,
  type AccountBillingRow,
} from "@/lib/billing/events";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCOUNT_COLUMNS = "id, plan_status, past_due_since, asaas_subscription_id";

/**
 * POST /api/billing/webhook — Asaas payment / subscription events.
 *
 * - Authenticated by the `asaas-access-token` header.
 * - Idempotent: the Asaas event id is stored in billing_events first;
 *   a redelivery hits the primary key and is acknowledged untouched.
 * - Unknown events and unknown accounts are acknowledged with 200,
 *   because Asaas pauses the whole queue after repeated failures.
 * - A failed state update removes the event row and returns 500 so
 *   Asaas retries it.
 */
export async function POST(request: Request) {
  const auth = checkAsaasWebhookAuth(request);
  if (auth === "unconfigured") {
    return NextResponse.json({ error: "Billing webhook not configured" }, { status: 503 });
  }
  if (auth === "unauthorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const event = parseAsaasEvent(await request.json().catch(() => null));
  if (!event) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const admin = supabaseAdmin();

  // Find the account: by current subscription first, then by the
  // account id we sent as externalReference.
  let account: AccountBillingRow | null = null;
  const subId = eventSubscriptionId(event);
  if (subId) {
    const { data } = await admin
      .from("accounts")
      .select(ACCOUNT_COLUMNS)
      .eq("asaas_subscription_id", subId)
      .maybeSingle();
    account = (data as AccountBillingRow | null) ?? null;
  }
  const ref = eventExternalReference(event);
  if (!account && ref && UUID_RE.test(ref)) {
    const { data } = await admin.from("accounts").select(ACCOUNT_COLUMNS).eq("id", ref).maybeSingle();
    account = (data as AccountBillingRow | null) ?? null;
  }

  const { error: insertErr } = await admin.from("billing_events").insert({
    id: event.id,
    event: event.event,
    account_id: account?.id ?? null,
    payload: event,
  });
  if (insertErr) {
    if (insertErr.code === "23505") {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    console.error("[POST /api/billing/webhook] event log failed:", insertErr);
    return NextResponse.json({ error: "Event log failed" }, { status: 500 });
  }

  if (!account) {
    return NextResponse.json({ ok: true, ignored: "unknown_account" });
  }

  const patch = billingPatchForEvent(account, event);
  if (!patch) {
    return NextResponse.json({ ok: true, ignored: "no_change" });
  }

  const { error: updateErr } = await admin.from("accounts").update(patch).eq("id", account.id);
  if (updateErr) {
    console.error("[POST /api/billing/webhook] account update failed:", updateErr);
    await admin.from("billing_events").delete().eq("id", event.id);
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, plan_status: patch.plan_status });
}
