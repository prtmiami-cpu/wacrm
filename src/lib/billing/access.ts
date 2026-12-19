// ============================================================
// Account access from billing state — pure, unit-testable, no I/O.
//
// Mirrors the columns added in migration 070. Rules (spec v2,
// RF01 + RF13):
//   - trialing, trial not over        → full access
//   - trialing, trial over            → read-only until they subscribe
//   - active                          → full access
//   - past_due, < 7 days since failure → full access (grace period)
//   - past_due, ≥ 7 days              → read-only
//   - canceled                        → read-only
// Data is never deleted here: read-only keeps everything visible.
// ============================================================

export type PlanStatus = 'trialing' | 'active' | 'past_due' | 'canceled';

export interface AccountBilling {
  plan_status: PlanStatus | string | null;
  trial_ends_at: string | null;
  past_due_since: string | null;
}

export type AccountAccess =
  | { mode: 'full'; reason: 'trial'; trialDaysLeft: number }
  | { mode: 'full'; reason: 'active' }
  | { mode: 'full'; reason: 'grace'; graceDaysLeft: number }
  | { mode: 'read_only'; reason: 'trial_ended' | 'past_due' | 'canceled' };

export const TRIAL_DAYS = 14;
export const PAST_DUE_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function toTime(value: string | null): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

/** Whole days remaining until `end`, rounded up; 0 once passed. */
function daysUntil(end: number, now: number): number {
  return Math.max(0, Math.ceil((end - now) / DAY_MS));
}

export function accountAccess(
  billing: AccountBilling,
  now: Date = new Date(),
): AccountAccess {
  const nowMs = now.getTime();

  switch (billing.plan_status) {
    case 'active':
      return { mode: 'full', reason: 'active' };
    case 'trialing': {
      const end = toTime(billing.trial_ends_at);
      if (end === null || end <= nowMs) {
        return { mode: 'read_only', reason: 'trial_ended' };
      }
      return { mode: 'full', reason: 'trial', trialDaysLeft: daysUntil(end, nowMs) };
    }
    case 'past_due': {
      const since = toTime(billing.past_due_since);
      // No timestamp means billing never recorded when it started:
      // treat the failure as starting now rather than locking out.
      const graceEnd = (since ?? nowMs) + PAST_DUE_GRACE_DAYS * DAY_MS;
      if (graceEnd <= nowMs) {
        return { mode: 'read_only', reason: 'past_due' };
      }
      return { mode: 'full', reason: 'grace', graceDaysLeft: daysUntil(graceEnd, nowMs) };
    }
    case 'canceled':
      return { mode: 'read_only', reason: 'canceled' };
    default:
      // Unknown or missing status (schema not migrated yet): don't
      // lock anyone out because of a deploy-order problem.
      return { mode: 'full', reason: 'active' };
  }
}
