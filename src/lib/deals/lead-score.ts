// ============================================================
// Lead score (0–100) — pure, unit-testable, no I/O.
//
// A quick "how hot is this deal" number for the kanban card, from
// data every deal already has. Weights:
//   stage progress   up to 40  (later stage in the pipeline = hotter)
//   recent activity  up to 30  (updated today = 30, fades over 30 days)
//   deal value       up to 20  (relative to the biggest open deal shown)
//   close date       up to 10  (expected to close within 30 days)
// Won deals score 100 and lost deals 0.
// ============================================================

export interface LeadScoreInput {
  status?: string | null;
  stageIndex: number;
  stageCount: number;
  value: number;
  maxValue: number;
  updatedAt?: string | null;
  expectedCloseDate?: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type LeadTemperature = 'cold' | 'warm' | 'hot';

export function leadScore(input: LeadScoreInput, now: Date = new Date()): number {
  if (input.status === 'won') return 100;
  if (input.status === 'lost') return 0;

  const stage =
    input.stageCount > 1
      ? (Math.min(Math.max(input.stageIndex, 0), input.stageCount - 1) /
          (input.stageCount - 1)) *
        40
      : 0;

  let activity = 0;
  const updated = input.updatedAt ? Date.parse(input.updatedAt) : NaN;
  if (!Number.isNaN(updated)) {
    const days = Math.max(0, (now.getTime() - updated) / DAY_MS);
    activity = Math.max(0, 1 - days / 30) * 30;
  }

  const value =
    input.maxValue > 0 && input.value > 0
      ? Math.min(input.value / input.maxValue, 1) * 20
      : 0;

  let close = 0;
  const closeAt = input.expectedCloseDate ? Date.parse(input.expectedCloseDate) : NaN;
  if (!Number.isNaN(closeAt)) {
    const days = (closeAt - now.getTime()) / DAY_MS;
    if (days >= -1 && days <= 30) close = 10;
  }

  return Math.round(stage + activity + value + close);
}

export function leadTemperature(score: number): LeadTemperature {
  if (score >= 70) return 'hot';
  if (score >= 40) return 'warm';
  return 'cold';
}
