import { describe, expect, it } from 'vitest';
import { accountAccess } from './access';

const NOW = new Date('2026-12-19T12:00:00Z');
const daysFromNow = (d: number) =>
  new Date(NOW.getTime() + d * 24 * 60 * 60 * 1000).toISOString();

describe('accountAccess', () => {
  it('gives full access during the trial with days left rounded up', () => {
    expect(
      accountAccess({ plan_status: 'trialing', trial_ends_at: daysFromNow(13.2), past_due_since: null }, NOW),
    ).toEqual({ mode: 'full', reason: 'trial', trialDaysLeft: 14 });
  });

  it('turns read-only when the trial is over', () => {
    expect(
      accountAccess({ plan_status: 'trialing', trial_ends_at: daysFromNow(-0.01), past_due_since: null }, NOW),
    ).toEqual({ mode: 'read_only', reason: 'trial_ended' });
  });

  it('gives full access to an active plan', () => {
    expect(
      accountAccess({ plan_status: 'active', trial_ends_at: daysFromNow(-30), past_due_since: null }, NOW),
    ).toEqual({ mode: 'full', reason: 'active' });
  });

  it('keeps a past-due account usable for 7 days, then read-only', () => {
    expect(
      accountAccess({ plan_status: 'past_due', trial_ends_at: null, past_due_since: daysFromNow(-6.5) }, NOW),
    ).toEqual({ mode: 'full', reason: 'grace', graceDaysLeft: 1 });
    expect(
      accountAccess({ plan_status: 'past_due', trial_ends_at: null, past_due_since: daysFromNow(-7) }, NOW),
    ).toEqual({ mode: 'read_only', reason: 'past_due' });
  });

  it('starts the grace period now when past_due_since is missing', () => {
    expect(
      accountAccess({ plan_status: 'past_due', trial_ends_at: null, past_due_since: null }, NOW),
    ).toEqual({ mode: 'full', reason: 'grace', graceDaysLeft: 7 });
  });

  it('makes a canceled account read-only', () => {
    expect(
      accountAccess({ plan_status: 'canceled', trial_ends_at: null, past_due_since: null }, NOW),
    ).toEqual({ mode: 'read_only', reason: 'canceled' });
  });

  it('does not lock anyone out when the status is unknown', () => {
    expect(
      accountAccess({ plan_status: null, trial_ends_at: null, past_due_since: null }, NOW),
    ).toEqual({ mode: 'full', reason: 'active' });
  });
});
