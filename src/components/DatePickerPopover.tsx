import {
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Repeat,
  Sofa,
  Sun,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { RepeatRule } from '../types/task';
import { buildMonthGrid } from '../utils/calendar';
import { getLocalDateString } from '../utils/tasks';
import { SegmentedTimeInput } from './SegmentedDateTimeInputs';

interface DatePickerPopoverProps {
  open: boolean;
  dueDate: string | null;
  dueTime: string | null;
  repeat: RepeatRule;
  onApply: (next: {
    dueDate: string | null;
    dueTime: string | null;
    repeat: RepeatRule;
    changed: boolean;
  }) => void;
  onClose: () => void;
}

function addLocalDays(days: number): string {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12, 0, 0);
  return getLocalDateString(next);
}

function getWeekendDate(): string {
  const now = new Date();
  const day = now.getDay();
  const delta = day === 6 ? 7 : 6 - day;
  return addLocalDays(delta);
}

function getNextMondayDate(): string {
  const now = new Date();
  const day = now.getDay();
  const delta = day === 0 ? 1 : 8 - day;
  return addLocalDays(delta);
}

export function DatePickerPopover({
  open,
  dueDate,
  dueTime,
  repeat,
  onApply,
  onClose,
}: DatePickerPopoverProps) {
  const now = new Date();
  const todayStr = getLocalDateString(now);
  const tomorrowStr = addLocalDays(1);
  const weekendStr = getWeekendDate();
  const nextMondayStr = getNextMondayDate();

  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth());
  const [draftDate, setDraftDate] = useState<string | null>(dueDate);
  const [draftTime, setDraftTime] = useState<string>(dueTime ?? '');
  const [draftRepeat, setDraftRepeat] = useState<RepeatRule>(repeat);
  const [timeError, setTimeError] = useState<string | null>(null);

  const openedSnapshotRef = useRef<{
    dueDate: string | null;
    dueTime: string | null;
    repeat: RepeatRule;
  }>({
    dueDate: null,
    dueTime: null,
    repeat: 'none',
  });
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const current = new Date();
      const anchor = dueDate
        ? { year: Number(dueDate.slice(0, 4)), month: Number(dueDate.slice(5, 7)) - 1 }
        : { year: current.getFullYear(), month: current.getMonth() };
      setViewYear(anchor.year);
      setViewMonth(anchor.month);
      setDraftDate(dueDate);
      setDraftTime(dueTime ?? '');
      setDraftRepeat(repeat);
      setTimeError(null);
      openedSnapshotRef.current = {
        dueDate: dueDate ?? null,
        dueTime: dueTime ?? null,
        repeat,
      };
    }
    wasOpenRef.current = open;
  }, [open, dueDate, dueTime, repeat]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const monthLabel = useMemo(
    () =>
      new Date(viewYear, viewMonth, 1, 12, 0, 0).toLocaleDateString('en-US', {
        month: 'short',
        year: 'numeric',
      }),
    [viewYear, viewMonth]
  );

  if (!open) return null;

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1, 12, 0, 0);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const quickSelectDate = (targetDate: string | null) => {
    setDraftDate(targetDate);
    if (!draftTime && !timeError) {
      const snap = openedSnapshotRef.current;
      const changed =
        targetDate !== snap.dueDate || null !== snap.dueTime || draftRepeat !== snap.repeat;
      onApply({ dueDate: targetDate, dueTime: null, repeat: draftRepeat, changed });
      onClose();
    }
  };

  const handleSave = () => {
    if (timeError) return;
    const resolvedDate = draftDate || (draftTime ? todayStr : null);
    const resolvedTime = draftTime || null;
    const snap = openedSnapshotRef.current;
    const changed =
      resolvedDate !== snap.dueDate ||
      resolvedTime !== snap.dueTime ||
      draftRepeat !== snap.repeat;
    onApply({
      dueDate: resolvedDate,
      dueTime: resolvedTime,
      repeat: draftRepeat,
      changed,
    });
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/35 sm:bg-transparent"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Schedule date and time"
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-2xl border border-[#E6E1DA] bg-white shadow-xl dark:border-[#343434] dark:bg-[#242424] sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:top-full sm:mt-1.5 sm:max-h-[480px] sm:w-[300px] sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-[#EFECE6] px-4 py-2.5 dark:border-[#343434] sm:hidden">
          <span className="text-sm font-semibold text-[#1F1F1F] dark:text-white">Schedule</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close date picker"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999] dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3.5 pt-2.5 pb-2 sm:p-3">
          <div className="space-y-0.5 border-b border-[#EFECE6] pb-2 dark:border-[#343434]">
            <button
              type="button"
              onClick={() => quickSelectDate(todayStr)}
              className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2F2F2F]"
            >
              <span className="flex items-center gap-2">
                <Calendar className="h-3.5 w-3.5 text-[#16A34A]" />
                <span>Today</span>
              </span>
              <span className="text-[11px] text-[#6B7280] dark:text-[#999999]">
                {now.toLocaleDateString('en-US', { weekday: 'short' })}
              </span>
            </button>

            <button
              type="button"
              onClick={() => quickSelectDate(tomorrowStr)}
              className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2F2F2F]"
            >
              <span className="flex items-center gap-2">
                <Sun className="h-3.5 w-3.5 text-[#D97706]" />
                <span>Tomorrow</span>
              </span>
              <span className="text-[11px] text-[#6B7280] dark:text-[#999999]">
                {new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toLocaleDateString(
                  'en-US',
                  { weekday: 'short' }
                )}
              </span>
            </button>

            <button
              type="button"
              onClick={() => quickSelectDate(weekendStr)}
              className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2F2F2F]"
            >
              <span className="flex items-center gap-2">
                <Sofa className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>This weekend</span>
              </span>
              <span className="text-[11px] text-[#6B7280] dark:text-[#999999]">Sat</span>
            </button>

            <button
              type="button"
              onClick={() => quickSelectDate(nextMondayStr)}
              className="flex min-h-[34px] w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2F2F2F]"
            >
              <span className="flex items-center gap-2">
                <CalendarDays className="h-3.5 w-3.5 text-[#7C3AED]" />
                <span>Next week</span>
              </span>
              <span className="text-[11px] text-[#6B7280] dark:text-[#999999]">Mon</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setDraftDate(null);
                setDraftTime('');
                setDraftRepeat('none');
                onApply({ dueDate: null, dueTime: null, repeat: 'none', changed: true });
                onClose();
              }}
              className="flex min-h-[34px] w-full items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#999999] dark:hover:bg-[#2F2F2F]"
            >
              <X className="h-3.5 w-3.5" />
              <span>No Date</span>
            </button>
          </div>

          <div className="py-2">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-[#1F1F1F] dark:text-white">
                {monthLabel}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  aria-label="Previous month"
                  className="flex h-6 w-6 items-center justify-center rounded text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999] dark:hover:bg-[#333333]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  aria-label="Next month"
                  className="flex h-6 w-6 items-center justify-center rounded text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999] dark:hover:bg-[#333333]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] font-medium text-[#6B7280] dark:text-[#999999]">
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, idx) => (
                <div key={idx} className="py-0.5">
                  {d}
                </div>
              ))}
              {cells.map((cell) => {
                const isSelected = cell.dateStr === draftDate;
                const isToday = cell.dateStr === todayStr;
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setDraftDate(cell.dateStr)}
                    className={`flex h-7 w-full items-center justify-center rounded-md text-xs font-medium transition-colors ${
                      isSelected
                        ? 'bg-[var(--dwp-accent)] font-semibold text-white'
                        : isToday
                          ? 'border border-[var(--dwp-accent)] text-[var(--dwp-accent)]'
                          : cell.inCurrentMonth
                            ? 'text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#333333]'
                            : 'text-[#9CA3AF] hover:bg-[#FBF6F0] dark:text-[#666666] dark:hover:bg-[#333333]'
                    }`}
                  >
                    {cell.dayNumber}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 border-t border-[#EFECE6] pt-2 dark:border-[#343434]">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#6B7280] dark:text-[#999999]">
                <Clock className="h-3.5 w-3.5" />
                Time
              </span>
              <SegmentedTimeInput
                value={draftTime}
                onChange={setDraftTime}
                onErrorChange={setTimeError}
                ariaLabel="Quick Add due time"
                className="min-h-[34px] text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#6B7280] dark:text-[#999999]">
                <Repeat className="h-3.5 w-3.5" />
                Repeat
              </span>
              <div className="flex items-center gap-1">
                {(['none', 'daily', 'weekly'] as RepeatRule[]).map((rule) => (
                  <button
                    key={rule}
                    type="button"
                    onClick={() => setDraftRepeat(rule)}
                    className={`rounded-md px-2 py-1 text-xs font-medium capitalize transition-colors ${
                      draftRepeat === rule
                        ? 'bg-[var(--dwp-accent)] text-white'
                        : 'bg-[#FBF6F0] text-[#1F1F1F] hover:bg-[#EFECE6] dark:bg-[#2F2F2F] dark:text-white dark:hover:bg-[#3B3B3B]'
                    }`}
                  >
                    {rule}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-[#EFECE6] bg-white px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] dark:border-[#343434] dark:bg-[#242424] sm:rounded-b-xl sm:pb-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] rounded-lg px-3 text-xs font-medium text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999] dark:hover:bg-[#333333]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={Boolean(timeError)}
            onClick={handleSave}
            className={`min-h-[34px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
              timeError
                ? 'cursor-not-allowed bg-[#E5E7EB] text-[#9CA3AF] dark:bg-[#333333] dark:text-[#666666]'
                : 'bg-[var(--dwp-accent)] text-white hover:bg-[var(--dwp-accent-hover)]'
            }`}
          >
            Save
          </button>
        </div>
      </div>
    </>
  );
}
