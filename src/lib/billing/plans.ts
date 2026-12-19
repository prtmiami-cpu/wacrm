// ============================================================
// SaaS plans (spec v2, RF13). The AI assistant is part of every
// plan: the platform supplies the provider key, so there is no
// separate AI charge. Prices are in BRL cents.
// ============================================================

export type PlanId = 'essencial' | 'profissional';
export type BillingMethod = 'PIX' | 'CREDIT_CARD';

export interface Plan {
  id: PlanId;
  /** Monthly price in BRL cents. */
  priceCents: number;
  /** Members (seats) included. */
  seats: number;
  /** AI replies included per month. */
  aiRepliesPerMonth: number;
  aiIncluded: true;
}

export const PLANS: readonly Plan[] = [
  { id: 'essencial', priceCents: 9700, seats: 3, aiRepliesPerMonth: 1000, aiIncluded: true },
  { id: 'profissional', priceCents: 19700, seats: 10, aiRepliesPerMonth: 5000, aiIncluded: true },
] as const;

export const BILLING_METHODS: readonly BillingMethod[] = ['PIX', 'CREDIT_CARD'];

export function getPlan(id: unknown): Plan | null {
  return PLANS.find((p) => p.id === id) ?? null;
}

export function isBillingMethod(value: unknown): value is BillingMethod {
  return typeof value === 'string' && (BILLING_METHODS as readonly string[]).includes(value);
}

/** Cents → the decimal value Asaas expects (9700 → 97). */
export function centsToValue(cents: number): number {
  return Math.round(cents) / 100;
}
