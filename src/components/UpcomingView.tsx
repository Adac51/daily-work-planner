import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Category, Task, TaskInput } from '../types/task';
import { buildReminderKey } from '../utils/sound';
import { getLocalDateString } from '../utils/tasks';
import { QuickAddComposer } from './QuickAddComposer';
import { TaskRow } from './TaskRow';

interface UpcomingViewProps {
  tasks: Task[];
  now: Date;
  todayStr: string;
  activeReminderKeys?: ReadonlySet<string>;
  smartDateParsing: boolean;
  autoReminderAtTime: boolean;
  onQuickAddSave: (input: TaskInput) => void | Promise<void>;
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

function addDays(base: Date, offset: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, 12, 0, 0, 0);
}

function formatDaySectionHeader(dateStr: string, todayStr: string, tomorrowStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0);
  const monthDay = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const weekday = dt.toLocaleDateString('en-US', { weekday: 'long' });
  if (dateStr === todayStr) return `${monthDay} · Today · ${weekday}`;
  if (dateStr === tomorrowStr) return `${monthDay} · Tomorrow · ${weekday}`;
  return `${monthDay} · ${weekday}`;
}

export function UpcomingView({
  tasks,
  now,
  todayStr,
  activeReminderKeys,
  smartDateParsing,
  autoReminderAtTime,
  onQuickAddSave,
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
}: UpcomingViewProps) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [activeDateFilter, setActiveDateFilter] = useState<string | null>(null);
  const [composerForDate, setComposerForDate] = useState<string | null>(null);

  const tomorrowStr = useMemo(() => getLocalDateString(addDays(now, 1)), [now]);

  // Sun–Sat week strip anchored to current week + weekOffset
  const weekDays = useMemo(() => {
    const dayOfWeek = now.getDay(); // 0 = Sun
    const sunday = addDays(now, -dayOfWeek + weekOffset * 7);
    return Array.from({ length: 7 }, (_, i) => {
      const dt = addDays(sunday, i);
      return {
        dateStr: getLocalDateString(dt),
        shortDay: dt.toLocaleDateString('en-US', { weekday: 'short' }),
        dayNum: dt.getDate(),
      };
    });
  }, [now, weekOffset]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const task of tasks) {
      if (!task.dueDate || task.dueDate <= todayStr) continue;
      const list = map.get(task.dueDate) ?? [];
      list.push(task);
      map.set(task.dueDate, list);
    }
    return map;
  }, [tasks, todayStr]);

  const upcomingDays = useMemo(() => {
    const startDate = activeDateFilter
      ? new Date(
          Number(activeDateFilter.slice(0, 4)),
          Number(activeDateFilter.slice(5, 7)) - 1,
          Number(activeDateFilter.slice(8, 10)),
          12,
          0,
          0
        )
      : addDays(now, 1);

    const result: string[] = [];
    const daysToShow = activeDateFilter ? 7 : 10;
    for (let i = 0; i < daysToShow; i += 1) {
      result.push(getLocalDateString(addDays(startDate, i)));
    }
    // Append any scheduled future dates beyond the rolling window
    const knownSet = new Set(result);
    const extraDates = Array.from(tasksByDate.keys())
      .filter((d) => d > todayStr && d >= result[0] && !knownSet.has(d))
      .sort();
    return [...result, ...extraDates];
  }, [activeDateFilter, now, tasksByDate, todayStr]);

  return (
    <div className="space-y-6">
      {/* Sun-Sat Week Strip */}
      <div className="border-b border-[#EFECE6] pb-3 dark:border-[#2C2C2C]">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
            {new Date(
              Number(weekDays[3].dateStr.slice(0, 4)),
              Number(weekDays[3].dateStr.slice(5, 7)) - 1,
              Number(weekDays[3].dateStr.slice(8, 10)),
              12
            ).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setWeekOffset(0);
                setActiveDateFilter(null);
              }}
              className="rounded-md border border-[#E6E1DA] px-2 py-1 text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:text-white dark:hover:bg-[#2A2A2A]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((prev) => prev - 1)}
              aria-label="Previous week"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#999999] dark:hover:bg-[#2A2A2A]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setWeekOffset((prev) => prev + 1)}
              aria-label="Next week"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#999999] dark:hover:bg-[#2A2A2A]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {weekDays.map((day) => {
            const isToday = day.dateStr === todayStr;
            const isSelected = activeDateFilter === day.dateStr;
            const hasTasks = (tasksByDate.get(day.dateStr)?.length ?? 0) > 0;
            const isPastOrToday = day.dateStr <= todayStr;
            return (
              <button
                key={day.dateStr}
                type="button"
                disabled={isPastOrToday}
                onClick={() =>
                  setActiveDateFilter((prev) => (prev === day.dateStr ? null : day.dateStr))
                }
                className={`flex flex-col items-center rounded-lg py-1.5 transition-colors ${
                  isSelected
                    ? 'bg-[var(--dwp-accent-wash)]'
                    : isPastOrToday
                      ? 'cursor-default opacity-50'
                      : 'hover:bg-[#FBF6F0] dark:hover:bg-[#242424]'
                }`}
              >
                <span className="text-[11px] font-medium text-[#6B7280] dark:text-[#999999]">
                  {day.shortDay}
                </span>
                <span
                  className={`mt-1 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                    isToday
                      ? 'bg-[var(--dwp-accent)] text-white'
                      : isSelected
                        ? 'text-[var(--dwp-accent)]'
                        : 'text-[#1F1F1F] dark:text-white'
                  }`}
                >
                  {day.dayNum}
                </span>
                <span
                  className={`mt-0.5 h-1 w-1 rounded-full ${
                    hasTasks ? 'bg-[var(--dwp-accent)]' : 'bg-transparent'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Stacked Future Day Sections */}
      {upcomingDays.map((dateStr) => {
        const dayTasks = tasksByDate.get(dateStr) ?? [];
        const isAddingHere = composerForDate === dateStr;
        return (
          <section key={dateStr} aria-label={formatDaySectionHeader(dateStr, todayStr, tomorrowStr)}>
            <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
              <h2 className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                {formatDaySectionHeader(dateStr, todayStr, tomorrowStr)}
              </h2>
              {dayTasks.length > 0 && (
                <span className="text-xs text-[#6B7280] tabular-nums dark:text-[#999999]">
                  {dayTasks.length}
                </span>
              )}
            </div>

            {dayTasks.map((task) => (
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

            {isAddingHere ? (
              <div className="mt-2">
                <QuickAddComposer
                  defaultDate={dateStr}
                  smartDateParsing={smartDateParsing}
                  autoReminderAtTime={autoReminderAtTime}
                  onSave={onQuickAddSave}
                  onCancel={() => setComposerForDate(null)}
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setComposerForDate(dateStr)}
                className="group mt-1 flex min-h-[36px] items-center gap-2 px-1 py-1 text-sm text-[#6B7280] hover:text-[var(--dwp-accent)] dark:text-[#999999] dark:hover:text-[var(--dwp-accent)]"
              >
                <Plus className="h-4 w-4 text-[var(--dwp-accent)]" />
                <span>Add task</span>
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
