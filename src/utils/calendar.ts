import type { Task } from '../types/task';
import { getLocalDateString, isTaskOverdue } from './tasks';

export interface CalendarCell {
  dateStr: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}

export interface DayTaskSummary {
  total: number;
  done: number;
  overdue: number;
}

export function buildMonthGrid(year: number, monthZeroIndexed: number): CalendarCell[] {
  const firstOfMonth = new Date(year, monthZeroIndexed, 1, 12, 0, 0);
  const startWeekday = firstOfMonth.getDay(); // 0 = Sun
  const daysInMonth = new Date(year, monthZeroIndexed + 1, 0, 12, 0, 0).getDate();
  const totalCells = startWeekday + daysInMonth > 35 ? 42 : 35;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const cellDate = new Date(year, monthZeroIndexed, 1 - startWeekday + i, 12, 0, 0);
    cells.push({
      dateStr: getLocalDateString(cellDate),
      dayNumber: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === monthZeroIndexed,
    });
  }
  return cells;
}

export function summarizeTasksByDate(
  tasks: Task[],
  now: Date = new Date()
): Record<string, DayTaskSummary> {
  const summary: Record<string, DayTaskSummary> = {};
  for (const task of tasks) {
    if (!task.dueDate) continue;
    const entry = summary[task.dueDate] ?? { total: 0, done: 0, overdue: 0 };
    entry.total += 1;
    if (task.status === 'done') entry.done += 1;
    if (isTaskOverdue(task, now)) entry.overdue += 1;
    summary[task.dueDate] = entry;
  }
  return summary;
}
