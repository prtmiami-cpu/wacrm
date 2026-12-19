import { describe, expect, it } from 'vitest';
import { groupTasks, sameLocalDay, taskBucket, weekDays } from './buckets';

const now = new Date(2026, 11, 19, 10, 0, 0); // local 19 Dec 10:00
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0, 0).toISOString();

describe('taskBucket', () => {
  it('sorts tasks into overdue, today, upcoming and done', () => {
    expect(taskBucket({ id: '1', due_at: at(19, 9), done_at: null }, now)).toBe('overdue');
    expect(taskBucket({ id: '2', due_at: at(19, 23), done_at: null }, now)).toBe('today');
    expect(taskBucket({ id: '3', due_at: at(20, 0), done_at: null }, now)).toBe('upcoming');
    expect(taskBucket({ id: '4', due_at: at(1, 0), done_at: at(2, 0) }, now)).toBe('done');
  });
});

describe('groupTasks', () => {
  it('orders each bucket by due time and done by completion, newest first', () => {
    const g = groupTasks(
      [
        { id: 'b', due_at: at(22, 9), done_at: null },
        { id: 'a', due_at: at(21, 9), done_at: null },
        { id: 'x', due_at: at(1, 9), done_at: at(3, 9) },
        { id: 'y', due_at: at(1, 9), done_at: at(5, 9) },
      ],
      now,
    );
    expect(g.upcoming.map((t) => t.id)).toEqual(['a', 'b']);
    expect(g.done.map((t) => t.id)).toEqual(['y', 'x']);
    expect(g.overdue).toEqual([]);
  });
});

describe('weekDays', () => {
  it('returns 7 consecutive local days, across a month boundary', () => {
    const days = weekDays(new Date(2026, 11, 29, 15));
    expect(days).toHaveLength(7);
    expect(days[0].getDate()).toBe(29);
    expect(days[3].getMonth()).toBe(0);
    expect(days[3].getDate()).toBe(1);
    expect(sameLocalDay(days[0], new Date(2026, 11, 29, 23, 59))).toBe(true);
  });
});
