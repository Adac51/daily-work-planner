import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Category, Task, TaskInput } from '../types/task';
import { buildMonthGrid, summarizeTasksByDate } from '../utils/calendar';
import { buildReminderKey } from '../utils/sound';
import { formatScheduledCountLabel } from '../utils/tasks';
import { TaskRow } from './TaskRow';

interface CalendarViewProps {
  tasks: Task[];
  now: Date;
  todayStr: string;
  activeReminderKeys?: ReadonlySet<string>;
  selectedDate: string;
  viewYear?: number;
  viewMonth?: number;
  onSelectDate: (dateStr: string) => void;
  onMonthChange?: (year: number, monthIndex: number) => void;
  onAddTaskForDate: (dateStr: string) => void;
  onToggleDone: (task: Task) => void;
  onToggleFocus: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onOpenComment: (task: Task) => void;
  onGoToProject: (category: Category) => void;
  onQuickUpdate: (task: Task, patch: Partial<TaskInput>) => void | Promise<void>;
  onDuplicate: (task: Task) => void;
  onCopyTask: (task: Task) => void;
  onDelete: (task: Task) => void;
  onViewPhoto: (task: Task) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseMonthAnchor(dateStr: string): { year: number; month: number } {
  const [y, m] = dateStr.split('-').map(Number);
  if (y && m) {
    return { year: y, month: m - 1 };
  }
  const today = new Date();
  return { year: today.getFullYear(), month: today.getMonth() };
}

function formatSelectedHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function CalendarView({
  tasks,
  now,
  todayStr,
  activeReminderKeys,
  selectedDate,
  viewYear: controlledYear,
  viewMonth: controlledMonth,
  onSelectDate,
  onMonthChange,
  onAddTaskForDate,
  onToggleDone,
  onToggleFocus,
  onOpenDetail,
  onOpenComment,
  onGoToProject,
  onQuickUpdate,
  onDuplicate,
  onCopyTask,
  onDelete,
  onViewPhoto,
}: CalendarViewProps) {
  const initialAnchor = parseMonthAnchor(selectedDate);
  const [uncontrolledYear, setUncontrolledYear] = useState(initialAnchor.year);
  const [uncontrolledMonth, setUncontrolledMonth] = useState(initialAnchor.month);
  const viewYear = controlledYear ?? uncontrolledYear;
  const viewMonth = controlledMonth ?? uncontrolledMonth;

  const monthLabel = useMemo(() => {
    return new Date(viewYear, viewMonth, 1, 12, 0, 0).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [viewYear, viewMonth]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const summaryByDate = useMemo(() => summarizeTasksByDate(tasks, now), [tasks, now]);

  const selectedDayTasks = useMemo(
    () => tasks.filter((task) => task.dueDate === selectedDate),
    [tasks, selectedDate]
  );

  const handleStepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1, 12, 0, 0);
    const nextYear = next.getFullYear();
    const nextMonth = next.getMonth();
    setUncontrolledYear(nextYear);
    setUncontrolledMonth(nextMonth);
    onMonthChange?.(nextYear, nextMonth);
  };

  const handleJumpToday = () => {
    const nextYear = now.getFullYear();
    const nextMonth = now.getMonth();
    setUncontrolledYear(nextYear);
    setUncontrolledMonth(nextMonth);
    onSelectDate(todayStr);
    onMonthChange?.(nextYear, nextMonth);
  };

  return (
    <div className="space-y-6">
      <section
        aria-label="Month calendar"
        className="rounded-xl border border-[#EFECE6] bg-white p-4 dark:border-[#2C2C2C] dark:bg-[#202020] sm:p-5"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-[#1F1F1F] dark:text-white">{monthLabel}</h2>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleJumpToday}
              className="min-h-[34px] rounded-lg border border-[#E6E1DA] bg-white px-3 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white dark:hover:bg-[#2C2C2C]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleStepMonth(-1)}
              aria-label="Previous month"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E6E1DA] bg-white text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white dark:hover:bg-[#2C2C2C]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleStepMonth(1)}
              aria-label="Next month"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E6E1DA] bg-white text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white dark:hover:bg-[#2C2C2C]"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="py-1.5 text-xs font-medium text-[#6B7280] dark:text-[#999999]"
            >
              {day}
            </div>
          ))}

          {cells.map((cell) => {
            const summary = summaryByDate[cell.dateStr];
            const hasTasks = Boolean(summary && summary.total > 0);
            const isSelected = cell.dateStr === selectedDate;
            const isToday = cell.dateStr === todayStr;

            let dotColorClass = 'bg-[#6366F1]';
            if (summary) {
              if (summary.overdue > 0) dotColorClass = 'bg-[#EA5332]';
              else if (summary.done === summary.total) dotColorClass = 'bg-[#16A34A]';
            }
            if (isSelected) dotColorClass = 'bg-white';

            return (
              <button
                key={cell.dateStr}
                type="button"
                data-testid={`calendar-day-${cell.dateStr}`}
                data-has-tasks={hasTasks ? 'true' : 'false'}
                onClick={() => onSelectDate(cell.dateStr)}
                aria-pressed={isSelected}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-lg border px-1 py-1.5 transition-colors sm:min-h-[54px] ${
                  isSelected
                    ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent)] text-white'
                    : isToday
                      ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent-wash)] text-[#1F1F1F] dark:text-white'
                      : cell.inCurrentMonth
                        ? 'border-[#EFECE6] bg-white text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#2C2C2C] dark:bg-[#202020] dark:text-white dark:hover:bg-[#2A2A2A]'
                        : 'border-transparent text-[#9CA3AF] hover:bg-[#FBF6F0] dark:text-[#666666] dark:hover:bg-[#2A2A2A]'
                }`}
              >
                <span className="text-sm font-semibold tabular-nums">{cell.dayNumber}</span>
                <span className="flex h-2 items-center justify-center">
                  {hasTasks && (
                    <span
                      data-testid={`calendar-dot-${cell.dateStr}`}
                      className={`h-1.5 w-1.5 rounded-full ${dotColorClass}`}
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section aria-label="Tasks for selected date" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFECE6] pb-2 dark:border-[#2C2C2C]">
          <div>
            <h3 className="text-base font-bold text-[#1F1F1F] dark:text-white">
              {formatSelectedHeading(selectedDate)}
            </h3>
            <p
              data-testid="calendar-scheduled-count"
              className="text-xs text-[#6B7280] tabular-nums dark:text-[#999999]"
            >
              {formatScheduledCountLabel(selectedDayTasks.length)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onAddTaskForDate(selectedDate)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--dwp-accent)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add task</span>
          </button>
        </div>

        {selectedDayTasks.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-center">
            <CalendarDays className="h-7 w-7 text-[#9CA3AF]" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-[#1F1F1F] dark:text-white">
              No tasks scheduled on this date
            </p>
          </div>
        ) : (
          <div>
            {selectedDayTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                todayStr={todayStr}
                reminderDue={Boolean(activeReminderKeys?.has(buildReminderKey(task)))}
                onToggleDone={onToggleDone}
                onToggleFocus={onToggleFocus}
                onOpenDetail={onOpenDetail}
                onOpenComment={onOpenComment}
                onGoToProject={onGoToProject}
                onQuickUpdate={onQuickUpdate}
                onDuplicate={onDuplicate}
                onCopyTask={onCopyTask}
                onDelete={onDelete}
                onViewPhoto={onViewPhoto}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
