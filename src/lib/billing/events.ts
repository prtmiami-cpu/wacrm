// ============================================================
// Asaas webhook event → account billing state. Pure, no I/O.
//
// Feeds the columns from migration 070, which access.ts turns into
// full / read-only access:
//   PAYMENT_RECEIVED | PAYMENT_CONFIRMED  → active, clears past_due_since
//   PAYMENT_OVERDUE                       → past_due, keeps the FIRST
//                                           failure time (the 7-day
//                                           clock must not restart)
//   SUBSCRIPTION_DELETED | _INACTIVATED   → canceled, only for the
//                                           account's current
//                                           subscription
// Everything else is acknowledged and ignored.
// ============================================================

import type { PlanStatus } from './access';

export interface AsaasWebhookEvent {
  id: string;
  event: string;
  payment?: {
    id?: string;
    subscription?: string | null;
    externalReference?: string | null;
  } | null;
  subscription?: {
    id?: string;
    externalReference?: string | null;
  } | null;
}

export interface AccountBillingRow {
  id: string;
  plan_status: PlanStatus | string | null;
  past_due_since: string | null;
  asaas_subscription_id: string | null;
}

export interface BillingPatch {
  plan_status: PlanStatus;
  past_due_since: string | null;
}

export function parseAsaasEvent(body: unknown): AsaasWebhookEvent | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.id !== 'string' || !b.id || typeof b.event !== 'string' || !b.event) return null;
  return b as unknown as AsaasWebhookEvent;
}

/** The subscription id an event refers to, if any. */
export function eventSubscriptionId(e: AsaasWebhookEvent): string | null {
  return e.payment?.subscription || e.subscription?.id || null;
}

/** The account id we put in externalReference at checkout. */
export function eventExternalReference(e: AsaasWebhookEvent): string | null {
  return e.payment?.externalReference || e.subscription?.externalReference || null;
}

export function billingPatchForEvent(
  account: AccountBillingRow,
  e: AsaasWebhookEvent,
  now: Date = new Date(),
): BillingPatch | null {
  // An event about an older subscription (e.g. one replaced before)
  // must never change the state of the current one.
  const subId = eventSubscriptionId(e);
  if (subId && account.asaas_subscription_id && subId !== account.asaas_subscription_id) {
    return null;
  }

  switch (e.event) {
    case 'PAYMENT_RECEIVED':
    case 'PAYMENT_CONFIRMED':
      return { plan_status: 'active', past_due_since: null };
    case 'PAYMENT_OVERDUE':
      if (account.plan_status === 'canceled') return null;
      return {
        plan_status: 'past_due',
        past_due_since:
          account.plan_status === 'past_due' && account.past_due_since
            ? account.past_due_since
            : now.toISOString(),
      };
    case 'SUBSCRIPTION_DELETED':
    case 'SUBSCRIPTION_INACTIVATED':
      if (!subId || subId !== account.asaas_subscription_id) return null;
      return { plan_status: 'canceled', past_due_since: account.past_due_since };
    default:
      return null;
  }
}
