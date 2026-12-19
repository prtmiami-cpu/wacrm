import { describe, expect, it } from 'vitest';
import { leadScore, leadTemperature } from './lead-score';

const NOW = new Date('2026-12-19T12:00:00Z');
const base = { stageIndex: 0, stageCount: 5, value: 0, maxValue: 0 };

describe('leadScore', () => {
  it('pins won to 100 and lost to 0', () => {
    expect(leadScore({ ...base, status: 'won' }, NOW)).toBe(100);
    expect(leadScore({ ...base, status: 'lost', stageIndex: 4 }, NOW)).toBe(0);
  });

  it('scores a stale first-stage deal with no value as 0', () => {
    expect(leadScore({ ...base, updatedAt: '2026-10-01T00:00:00Z' }, NOW)).toBe(0);
  });

  it('reaches 100 for the hottest possible open deal', () => {
    expect(
      leadScore(
        {
          status: 'open',
          stageIndex: 4,
          stageCount: 5,
          value: 5000,
          maxValue: 5000,
          updatedAt: NOW.toISOString(),
          expectedCloseDate: '2026-12-25',
        },
        NOW,
      ),
    ).toBe(100);
  });

  it('weights stage progress, activity, value and close date', () => {
    expect(
      leadScore(
        {
          stageIndex: 2,
          stageCount: 5,
          value: 1000,
          maxValue: 4000,
          updatedAt: '2026-12-04T12:00:00Z', // 15 days ago → 15
          expectedCloseDate: '2027-03-01', // too far → 0
        },
        NOW,
      ),
    ).toBe(20 + 15 + 5);
  });

  it('handles a single-stage pipeline and bad dates', () => {
    expect(
      leadScore({ stageIndex: 0, stageCount: 1, value: 1, maxValue: 0, updatedAt: 'x' }, NOW),
    ).toBe(0);
  });
});

describe('leadTemperature', () => {
  it('buckets the score', () => {
    expect(leadTemperature(39)).toBe('cold');
    expect(leadTemperature(40)).toBe('warm');
    expect(leadTemperature(70)).toBe('hot');
  });
});
