import { describe, expect, it } from 'vitest';
import { accountAccess } from './access';
import { billingPatchForEvent, parseAsaasEvent, type AccountBillingRow } from './events';

const NOW = new Date('2026-12-19T12:00:00Z');
const base: AccountBillingRow = {
  id: 'acc',
  plan_status: 'trialing',
  past_due_since: null,
  asaas_subscription_id: 'sub_1',
};
const ev = (event: string, subscription: string | null = 'sub_1') => ({
  id: 'evt_1',
  event,
  payment: { id: 'pay_1', subscription, externalReference: 'acc' },
});

describe('parseAsaasEvent', () => {
  it('needs an id and an event name', () => {
    expect(parseAsaasEvent({ id: 'evt', event: 'PAYMENT_RECEIVED' })).not.toBeNull();
    expect(parseAsaasEvent({ event: 'PAYMENT_RECEIVED' })).toBeNull();
    expect(parseAsaasEvent(null)).toBeNull();
  });
});

describe('billingPatchForEvent (RF13)', () => {
  it.each(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'])('%s activates the plan', (name) => {
    const patch = billingPatchForEvent({ ...base, plan_status: 'past_due', past_due_since: 'x' }, ev(name), NOW);
    expect(patch).toEqual({ plan_status: 'active', past_due_since: null });
  });

  it('PAYMENT_OVERDUE starts the 7-day grace period', () => {
    const patch = billingPatchForEvent({ ...base, plan_status: 'active' }, ev('PAYMENT_OVERDUE'), NOW);
    expect(patch).toEqual({ plan_status: 'past_due', past_due_since: NOW.toISOString() });
  });

  it('a second overdue charge keeps the first failure date', () => {
    const since = '2026-12-10T00:00:00.000Z';
    const patch = billingPatchForEvent(
      { ...base, plan_status: 'past_due', past_due_since: since },
      ev('PAYMENT_OVERDUE'),
      NOW,
    );
    expect(patch?.past_due_since).toBe(since);
  });

  it('end to end: full access for 7 days after the failure, read-only after', () => {
    const patch = billingPatchForEvent({ ...base, plan_status: 'active' }, ev('PAYMENT_OVERDUE'), NOW)!;
    const day6 = new Date(NOW.getTime() + 6 * 86400000);
    const day7 = new Date(NOW.getTime() + 7 * 86400000);
    expect(accountAccess({ ...patch, trial_ends_at: null }, day6).mode).toBe('full');
    expect(accountAccess({ ...patch, trial_ends_at: null }, day7)).toEqual({
      mode: 'read_only',
      reason: 'past_due',
    });
  });

  it('subscription deletion cancels only the current subscription', () => {
    const e = { id: 'evt', event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_1' } };
    expect(billingPatchForEvent(base, e, NOW)?.plan_status).toBe('canceled');
    const old = { id: 'evt', event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_old' } };
    expect(billingPatchForEvent(base, old, NOW)).toBeNull();
  });

  it('ignores payments of an older subscription', () => {
    expect(billingPatchForEvent(base, ev('PAYMENT_RECEIVED', 'sub_old'), NOW)).toBeNull();
  });

  it('does not move a canceled account to past_due', () => {
    expect(billingPatchForEvent({ ...base, plan_status: 'canceled' }, ev('PAYMENT_OVERDUE'), NOW)).toBeNull();
  });

  it('ignores events it does not handle', () => {
    expect(billingPatchForEvent(base, ev('PAYMENT_CREATED'), NOW)).toBeNull();
  });
});
