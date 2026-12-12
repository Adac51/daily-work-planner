import { ArrowUp, Bell, Calendar, ChevronDown, Flag, Hash, Inbox, Repeat, RotateCcw, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Priority, RepeatRule, TaskInput } from '../types/task';
import { formatTime12Label } from '../utils/dateTimeInput';
import { parseQuickAddText } from '../utils/naturalLanguage';
import { formatShortDueChip, getLocalDateString } from '../utils/tasks';
import { DatePickerPopover } from './DatePickerPopover';
import { ProjectPickerPopover } from './ProjectPickerPopover';

interface QuickAddComposerProps {
  defaultDate?: string | null;
  defaultCategory?: Category;
  smartDateParsing: boolean;
  autoReminderAtTime: boolean;
  autoFocus?: boolean;
  onSave: (input: TaskInput) => void | Promise<void>;
  onCancel: () => void;
}

const PRIORITY_OPTIONS: Array<{ value: Priority; label: string; color: string }> = [
  { value: 'High', label: 'Priority 1', color: '#EA5332' },
  { value: 'Medium', label: 'Priority 2', color: '#F59E0B' },
  { value: 'Low', label: 'Priority 3', color: '#2563EB' },
  { value: 'None', label: 'Priority 4', color: '#9CA3AF' },
];

export function QuickAddComposer({
  defaultDate = null,
  defaultCategory = 'Inbox',
  smartDateParsing,
  autoReminderAtTime,
  autoFocus = true,
  onSave,
  onCancel,
}: QuickAddComposerProps) {
  const [rawTitle, setRawTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [manualDueDate, setManualDueDate] = useState<string | null | undefined>(undefined);
  const [manualDueTime, setManualDueTime] = useState<string | null | undefined>(undefined);
  const [manualRepeat, setManualRepeat] = useState<RepeatRule | undefined>(undefined);
  const [manualCategory, setManualCategory] = useState<Category | undefined>(undefined);
  const [manualPriority, setManualPriority] = useState<Priority | undefined>(undefined);
  const [reminderEnabled, setReminderEnabled] = useState(true);

  const [dateOpen, setDateOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) {
      titleInputRef.current?.focus();
    }
  }, [autoFocus]);

  const syncScroll = () => {
    if (backdropRef.current && titleInputRef.current) {
      backdropRef.current.scrollLeft = titleInputRef.current.scrollLeft;
    }
  };

  const parsed = useMemo(
    () =>
      parseQuickAddText(rawTitle, {
        defaultDate,
        defaultCategory,
        smartDateParsing,
        autoReminderAtTime,
      }),
    [rawTitle, defaultDate, defaultCategory, smartDateParsing, autoReminderAtTime]
  );

  const hasManualScheduleOverride =
    manualDueDate !== undefined || manualDueTime !== undefined || manualRepeat !== undefined;

  const effectiveDueDate = manualDueDate !== undefined ? manualDueDate : parsed.dueDate;
  const effectiveDueTime = manualDueTime !== undefined ? manualDueTime : parsed.dueTime;
  const effectiveRepeat = manualRepeat !== undefined ? manualRepeat : parsed.repeat;
  const effectiveCategory = manualCategory !== undefined ? manualCategory : parsed.category;
  const effectivePriority = manualPriority !== undefined ? manualPriority : parsed.priority;
  const effectiveReminderTime =
    reminderEnabled && effectiveDueTime ? effectiveDueTime : null;

  const todayStr = getLocalDateString();
  const dateChipText = formatShortDueChip(effectiveDueDate, effectiveDueTime);
  const dateColorClass = !effectiveDueDate
    ? 'text-[#6B7280] dark:text-[#999999]'
    : effectiveDueDate < todayStr
      ? 'text-[#EA5332]'
      : effectiveDueDate === todayStr
        ? 'text-[#16A34A]'
        : 'text-[#6366F1] dark:text-[#818CF8]';

  const activePriorityMeta =
    PRIORITY_OPTIONS.find((opt) => opt.value === effectivePriority) ?? PRIORITY_OPTIONS[3];

  const finalTitle = parsed.cleanTitle.trim();
  const hasOnlyTokens = Boolean(rawTitle.trim()) && !finalTitle;

  const renderHighlightedText = () => {
    if (parsed.ranges.length === 0) return rawTitle;
    const segments: Array<{ text: string; highlighted: boolean }> = [];
    let cursor = 0;
    for (const r of parsed.ranges) {
      if (r.start > cursor) {
        segments.push({ text: rawTitle.slice(cursor, r.start), highlighted: false });
      }
      segments.push({ text: rawTitle.slice(r.start, r.end), highlighted: true });
      cursor = r.end;
    }
    if (cursor < rawTitle.length) {
      segments.push({ text: rawTitle.slice(cursor), highlighted: false });
    }
    return segments.map((seg, i) => (
      <Fragment key={i}>
        {seg.highlighted ? (
          <mark className="rounded bg-[#FDECE6] text-[#EA5332] dark:bg-[#EA5332]/25 dark:text-[#FF8A70]">
            {seg.text}
          </mark>
        ) : (
          <span>{seg.text}</span>
        )}
      </Fragment>
    ));
  };

  const resetManualSchedule = () => {
    setManualDueDate(undefined);
    setManualDueTime(undefined);
    setManualRepeat(undefined);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!finalTitle) return;

    const payload: TaskInput = {
      title: finalTitle,
      notes: notes.trim(),
      dueDate: effectiveDueDate,
      dueTime: effectiveDueTime,
      reminderTime: effectiveReminderTime,
      repeat: effectiveRepeat,
      isFocus: false,
      priority: effectivePriority,
      category: effectiveCategory,
      status: 'todo',
      subtasks: [],
    };

    setErrorMsg(null);
    setRawTitle('');
    setNotes('');
    resetManualSchedule();
    setManualCategory(undefined);
    setManualPriority(undefined);
    titleInputRef.current?.focus();

    Promise.resolve(onSave(payload)).catch((err) => {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save — check internet and try again'
      );
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="quick-add-composer"
      className="rounded-xl border border-[#DFDBD4] bg-white p-3.5 shadow-sm dark:border-[#343434] dark:bg-[#242424]"
    >
      {errorMsg && (
        <div
          role="alert"
          className="mb-2.5 rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#DC2626] dark:bg-[#3A1E1E] dark:text-[#FCA5A5]"
        >
          {errorMsg}
        </div>
      )}

      <div className="relative">
        <div
          ref={backdropRef}
          aria-hidden="true"
          className="pointer-events-none min-h-[28px] overflow-hidden whitespace-pre py-0.5 font-sans text-[15px] font-medium leading-[24px] tracking-normal text-transparent"
        >
          {rawTitle ? (
            <span className="text-[#1F1F1F] dark:text-white">{renderHighlightedText()}</span>
          ) : null}
        </div>
        <input
          ref={titleInputRef}
          type="text"
          value={rawTitle}
          onChange={(e) => {
            setRawTitle(e.target.value);
            requestAnimationFrame(syncScroll);
          }}
          onScroll={syncScroll}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onCancel();
            }
          }}
          placeholder="Task name e.g. Buy milk tomorrow 9am #Personal p1"
          aria-label="Quick add task name"
          className="absolute inset-0 w-full bg-transparent py-0.5 font-sans text-[15px] font-medium leading-[24px] tracking-normal text-transparent caret-[#1F1F1F] outline-none placeholder:text-[#9CA3AF] dark:caret-white"
        />
      </div>

      {hasOnlyTokens && (
        <p className="mt-1 text-[11px] font-medium text-[#D97706]">
          Add a task name before saving (date/time tokens alone are empty).
        </p>
      )}

      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Description"
        aria-label="Task description"
        className="mt-1 w-full bg-transparent text-xs text-[#6B7280] outline-none placeholder:text-[#9CA3AF] dark:text-[#BBBBBB] dark:placeholder:text-[#777777]"
      />

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <div className="relative flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setDateOpen((prev) => !prev);
              setPriorityOpen(false);
              setProjectOpen(false);
            }}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[#E6E1DA] px-2.5 py-1 text-xs font-medium hover:bg-[#FBF6F0] dark:border-[#383838] dark:hover:bg-[#2F2F2F] ${dateColorClass}`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>{dateChipText || 'Date'}</span>
          </button>

          {hasManualScheduleOverride && (
            <button
              type="button"
              onClick={resetManualSchedule}
              title="Manual schedule override active — click to restore smart text parsing"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#EA5332]/30 bg-[#FDECE6]/70 px-2 py-1 text-[11px] font-semibold text-[#EA5332] hover:bg-[#FDECE6] dark:bg-[#EA5332]/15 dark:text-[#FF8A70]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Manual · Reset</span>
            </button>
          )}

          <DatePickerPopover
            open={dateOpen}
            dueDate={effectiveDueDate}
            dueTime={effectiveDueTime}
            repeat={effectiveRepeat}
            onApply={(next) => {
              if (!next.changed) return;
              setManualDueDate(next.dueDate);
              setManualDueTime(next.dueTime);
              setManualRepeat(next.repeat);
            }}
            onClose={() => setDateOpen(false)}
          />
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setPriorityOpen((prev) => !prev);
              setDateOpen(false);
              setProjectOpen(false);
            }}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[#E6E1DA] px-2.5 py-1 text-xs font-medium text-[#4B5563] hover:bg-[#FBF6F0] dark:border-[#383838] dark:text-[#CCCCCC] dark:hover:bg-[#2F2F2F]"
          >
            <Flag className="h-3.5 w-3.5" style={{ color: activePriorityMeta.color }} />
            <span>
              {effectivePriority === 'High'
                ? 'P1'
                : effectivePriority === 'Medium'
                  ? 'P2'
                  : effectivePriority === 'Low'
                    ? 'P3'
                    : 'Priority'}
            </span>
          </button>

          {priorityOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setPriorityOpen(false)}
                aria-hidden="true"
              />
              <div className="absolute left-0 top-full z-40 mt-1 w-36 rounded-lg border border-[#E6E1DA] bg-white p-1 shadow-lg dark:border-[#343434] dark:bg-[#242424]">
                {PRIORITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setManualPriority(opt.value);
                      setPriorityOpen(false);
                    }}
                    className="flex min-h-[34px] w-full items-center gap-2 rounded-md px-2.5 text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#333333]"
                  >
                    <Flag className="h-3.5 w-3.5" style={{ color: opt.color }} />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {effectiveDueTime && (
          <button
            type="button"
            onClick={() => setReminderEnabled((prev) => !prev)}
            title="Toggle automatic reminder at task time"
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              reminderEnabled
                ? 'border-[#EA5332]/40 bg-[#FDECE6] text-[#EA5332] dark:bg-[#EA5332]/20 dark:text-[#FF8A70]'
                : 'border-[#E6E1DA] text-[#6B7280] dark:border-[#383838] dark:text-[#999999]'
            }`}
          >
            <Bell className="h-3.5 w-3.5" />
            <span>
              {reminderEnabled
                ? `At time of task (${formatTime12Label(effectiveDueTime)})`
                : 'Reminder off'}
            </span>
          </button>
        )}

        {effectiveRepeat !== 'none' && (
          <span className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#E6E1DA] px-2 py-1 text-xs font-medium capitalize text-[#6B7280] dark:border-[#383838] dark:text-[#CCCCCC]">
            <Repeat className="h-3.5 w-3.5" />
            {effectiveRepeat}
          </span>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-[#EFECE6] pt-2.5 dark:border-[#343434]">
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setProjectOpen((prev) => !prev);
              setDateOpen(false);
              setPriorityOpen(false);
            }}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[#4B5563] hover:bg-[#FBF6F0] dark:text-[#CCCCCC] dark:hover:bg-[#2F2F2F]"
          >
            {effectiveCategory === 'Inbox' ? (
              <Inbox className="h-3.5 w-3.5 text-[#2563EB]" />
            ) : (
              <Hash className="h-3.5 w-3.5 text-[#EA5332]" />
            )}
            <span>{effectiveCategory}</span>
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </button>

          <ProjectPickerPopover
            open={projectOpen}
            value={effectiveCategory}
            onSelect={(cat) => setManualCategory(cat)}
            onClose={() => setProjectOpen(false)}
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel quick add"
            className="flex h-8 w-8 items-center justify-center rounded-md bg-[#F3F0EC] text-[#6B7280] hover:bg-[#E6E1DA] hover:text-[#1F1F1F] dark:bg-[#333333] dark:text-[#CCCCCC] dark:hover:bg-[#444444]"
          >
            <X className="h-4 w-4" />
          </button>
          <button
            type="submit"
            disabled={!finalTitle}
            aria-label="Save task"
            className={`flex h-8 items-center gap-1 rounded-md px-3 text-xs font-semibold transition-colors ${
              !finalTitle
                ? 'cursor-not-allowed bg-[#E5E7EB] text-[#9CA3AF] dark:bg-[#333333] dark:text-[#666666]'
                : 'bg-[var(--dwp-accent)] text-white hover:bg-[var(--dwp-accent-hover)]'
            }`}
          >
            <ArrowUp className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Add task</span>
          </button>
        </div>
      </div>
    </form>
  );
}
