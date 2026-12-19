// ============================================================
// Task grouping for the Tasks page — pure, unit-testable.
// ============================================================

export interface TaskLike {
  id: string;
  due_at: string;
  done_at: string | null;
}

export type TaskBucket = 'overdue' | 'today' | 'upcoming' | 'done';

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Which list a task belongs in, by the viewer's local day. */
export function taskBucket(task: TaskLike, now: Date = new Date()): TaskBucket {
  if (task.done_at) return 'done';
  const due = Date.parse(task.due_at);
  if (due < now.getTime()) return 'overdue';
  const tomorrow = startOfDay(now) + 24 * 60 * 60 * 1000;
  return due < tomorrow ? 'today' : 'upcoming';
}

/** Groups tasks into buckets, each sorted by due time (done: newest first). */
export function groupTasks<T extends TaskLike>(
  tasks: T[],
  now: Date = new Date(),
): Record<TaskBucket, T[]> {
  const out: Record<TaskBucket, T[]> = { overdue: [], today: [], upcoming: [], done: [] };
  for (const task of tasks) out[taskBucket(task, now)].push(task);
  const byDue = (a: T, b: T) => Date.parse(a.due_at) - Date.parse(b.due_at);
  out.overdue.sort(byDue);
  out.today.sort(byDue);
  out.upcoming.sort(byDue);
  out.done.sort((a, b) => Date.parse(b.done_at!) - Date.parse(a.done_at!));
  return out;
}

/** The 7 local days starting at `start`'s day, for the week calendar. */
export function weekDays(start: Date): Date[] {
  const first = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  return Array.from({ length: 7 }, (_, i) =>
    new Date(first.getFullYear(), first.getMonth(), first.getDate() + i),
  );
}

export function sameLocalDay(a: Date, b: Date): boolean {
  return startOfDay(a) === startOfDay(b);
}
