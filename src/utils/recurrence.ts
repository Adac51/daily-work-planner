import type { RepeatRule, Subtask } from '../types/task.ts';

export function formatYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getNextRepeatDueDate(
  dueDate: string | null,
  repeat: RepeatRule,
  fallbackToday?: string | null
): string | null {
  if (repeat === 'none') return null;

  const anchorStr =
    dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate)
      ? dueDate
      : fallbackToday && /^\d{4}-\d{2}-\d{2}$/.test(fallbackToday)
        ? fallbackToday
        : formatYmd(new Date());

  const [year, month, day] = anchorStr.split('-').map(Number);
  const next = new Date(year, (month ?? 1) - 1, day ?? 1, 12, 0, 0);
  next.setDate(next.getDate() + (repeat === 'weekly' ? 7 : 1));
  return formatYmd(next);
}

export function resetSubtasksForNextOccurrence(subtasks: Subtask[]): Subtask[] {
  return subtasks.map((st, idx) => ({
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `step-${Date.now()}-${idx}`,
    title: st.title,
    done: false,
  }));
}
