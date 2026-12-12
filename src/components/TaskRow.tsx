import {
  ArrowRight,
  Bell,
  Calendar,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Copy,
  Edit3,
  Flag,
  FolderInput,
  Hash,
  Inbox,
  MessageSquare,
  MoreHorizontal,
  Repeat,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Category, Priority, Task, TaskInput } from '../types/task';
import { formatTime12Label } from '../utils/dateTimeInput';
import { formatShortDueChip, getLocalDateString, isTaskOverdue } from '../utils/tasks';
import { AuthenticatedImage } from './AuthenticatedImage';
import { SegmentedDateInput, SegmentedTimeInput } from './SegmentedDateTimeInputs';

interface TaskRowProps {
  task: Task;
  todayStr: string;
  compact?: boolean;
  reminderDue?: boolean;
  showPinnedBadge?: boolean;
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

type MenuPanel = 'main' | 'date' | 'deadline' | 'reminders' | 'deleteConfirm';

const PRIORITY_CIRCLE_COLORS: Record<Task['priority'], { border: string; bgHover: string }> = {
  High: { border: '#EA5332', bgHover: 'rgba(234, 83, 50, 0.14)' },
  Medium: { border: '#F59E0B', bgHover: 'rgba(245, 158, 11, 0.14)' },
  Low: { border: '#2563EB', bgHover: 'rgba(37, 99, 235, 0.14)' },
  None: { border: '#9CA3AF', bgHover: 'rgba(156, 163, 175, 0.14)' },
};

const PRIORITY_MENU_OPTIONS: Array<{ value: Priority; label: string; color: string }> = [
  { value: 'High', label: 'P1 High', color: '#EA5332' },
  { value: 'Medium', label: 'P2 Medium', color: '#F59E0B' },
  { value: 'Low', label: 'P3 Low', color: '#2563EB' },
  { value: 'None', label: 'P4 None', color: '#9CA3AF' },
];

const PROJECT_OPTIONS: Category[] = [
  'Inbox',
  'Getting Started',
  'Work',
  'School',
  'Personal',
  'Errand',
];

function getRelativeOffsetDate(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  return getLocalDateString(dt);
}

export function TaskRow({
  task,
  todayStr,
  compact = false,
  reminderDue = false,
  showPinnedBadge = false,
  onToggleDone,
  onToggleFocus: _onToggleFocus,
  onOpenDetail,
  onOpenComment,
  onGoToProject,
  onQuickUpdate,
  onDuplicate,
  onCopyTask,
  onDelete,
  onViewPhoto,
}: TaskRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<MenuPanel>('main');
  const [inlineExpand, setInlineExpand] = useState<'priority' | 'move' | null>(null);

  const [draftDate, setDraftDate] = useState(task.dueDate ?? '');
  const [draftTime, setDraftTime] = useState(task.dueTime ?? '');
  const [draftTimeError, setDraftTimeError] = useState<string | null>(null);
  const [draftReminderTime, setDraftReminderTime] = useState(task.reminderTime ?? '');
  const [draftReminderError, setDraftReminderError] = useState<string | null>(null);

  const rowRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const inlineExpandByClickRef = useRef(false);

  const isDone = task.status === 'done';
  const overdue = isTaskOverdue(task);
  const circleStyle = PRIORITY_CIRCLE_COLORS[task.priority] ?? PRIORITY_CIRCLE_COLORS.None;
  const dateLabel = formatShortDueChip(task.dueDate, task.dueTime);

  const dateColorClass = !task.dueDate
    ? 'text-[#6B7280] dark:text-[#999999]'
    : overdue
      ? 'text-[#EA5332]'
      : task.dueDate === todayStr
        ? 'text-[#16A34A]'
        : 'text-[#6366F1] dark:text-[#818CF8]';

  const completedSteps = task.subtasks.filter((s) => s.done).length;

  const openMenu = () => {
    setPanel('main');
    setInlineExpand(null);
    inlineExpandByClickRef.current = false;
    setDraftDate(task.dueDate ?? '');
    setDraftTime(task.dueTime ?? '');
    setDraftTimeError(null);
    setDraftReminderTime(task.reminderTime ?? task.dueTime ?? '');
    setDraftReminderError(null);
    setMenuOpen(true);
  };

  const closeMenu = () => {
    setMenuOpen(false);
    setPanel('main');
    setInlineExpand(null);
    inlineExpandByClickRef.current = false;
    setDraftTimeError(null);
    setDraftReminderError(null);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (rowRef.current && !rowRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMenu();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = () => {
    longPressFiredRef.current = false;
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      openMenu();
    }, 480);
  };

  const handleMainContentClick = () => {
    if (longPressFiredRef.current) {
      longPressFiredRef.current = false;
      return;
    }
    onOpenDetail(task);
  };

  const handleSaveSchedulePanel = () => {
    if (draftTimeError) return;
    void onQuickUpdate(task, {
      dueDate: draftDate.trim() || null,
      dueTime: draftTime.trim() || null,
    });
    closeMenu();
  };

  const handleSaveReminderPanel = () => {
    if (draftReminderError) return;
    void onQuickUpdate(task, {
      reminderTime: draftReminderTime.trim() || null,
    });
    closeMenu();
  };

  return (
    <div
      ref={rowRef}
      data-testid={`task-row-${task.id}`}
      className={`group relative flex items-start gap-3 border-b border-[#EFECE6] px-1 transition-colors hover:bg-[#FAF7F3]/70 dark:border-[#2C2C2C] dark:hover:bg-[#242424] ${
        menuOpen ? 'z-30 bg-[#FAF7F3]/80 dark:bg-[#242424]' : ''
      } ${compact ? 'py-2.5' : 'py-3'}`}
    >
      {/* Priority Circle Checkbox */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleDone(task);
        }}
        aria-label={isDone ? `Mark "${task.title}" incomplete` : `Complete "${task.title}"`}
        aria-pressed={isDone}
        style={{
          borderColor: isDone ? '#9CA3AF' : circleStyle.border,
          backgroundColor: isDone ? '#9CA3AF' : undefined,
        }}
        className="mt-0.5 flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full border-[1.75px] transition-colors hover:opacity-80"
      >
        <Check
          className={`h-3 w-3 stroke-[2.5] transition-opacity ${
            isDone ? 'text-white opacity-100' : 'text-[#6B7280] opacity-0 group-hover:opacity-60'
          }`}
        />
      </button>

      {/* Main Content */}
      <div
        onClick={handleMainContentClick}
        onTouchStart={handleTouchStart}
        onTouchEnd={clearLongPress}
        onTouchMove={clearLongPress}
        onTouchCancel={clearLongPress}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenDetail(task);
          }
        }}
        className="min-w-0 flex-1 cursor-pointer text-left outline-none"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p
              className={`text-[14.5px] font-normal leading-snug ${
                isDone
                  ? 'text-[#9CA3AF] line-through dark:text-[#777777]'
                  : 'text-[#1F1F1F] dark:text-white'
              }`}
            >
              {task.title}
            </p>
            {task.notes && !compact && (
              <p className="mt-0.5 line-clamp-1 text-xs text-[#6B7280] dark:text-[#999999]">
                {task.notes}
              </p>
            )}
          </div>

          {task.photoKey && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onViewPhoto(task);
              }}
              aria-label={`View attachment for ${task.title}`}
              className="shrink-0 overflow-hidden rounded-md border border-[#E6E1DA] dark:border-[#343434]"
            >
              <AuthenticatedImage
                photoKey={task.photoKey}
                photoUrl={task.photoUrl}
                variant="thumb"
                alt={`Attachment for ${task.title}`}
                className="h-10 w-10 object-cover"
              />
            </button>
          )}
        </div>

        {/* Strict metadata order: project · date · label */}
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
          <span className="inline-flex items-center gap-1 text-[#6B7280] dark:text-[#999999]">
            {task.category === 'Inbox' ? (
              <Inbox className="h-3 w-3 text-[#2563EB]" />
            ) : (
              <Hash className="h-3 w-3 text-[#EA5332]" />
            )}
            <span>{task.category}</span>
          </span>

          {dateLabel && (
            <>
              <span className="text-[#D1D5DB] dark:text-[#555555]">·</span>
              <span className={`inline-flex items-center gap-1 font-medium ${dateColorClass}`}>
                <Calendar className="h-3 w-3" />
                <span>{dateLabel}</span>
                {task.repeat !== 'none' && <Repeat className="h-3 w-3 opacity-80" />}
              </span>
            </>
          )}

          {(task.label ||
            task.status === 'doing' ||
            (showPinnedBadge && task.isFocus) ||
            task.subtasks.length > 0 ||
            task.reminderTime) && (
            <>
              <span className="text-[#D1D5DB] dark:text-[#555555]">·</span>
              <span className="inline-flex flex-wrap items-center gap-1.5 text-[#6B7280] dark:text-[#999999]">
                {showPinnedBadge && task.isFocus && (
                  <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309] dark:bg-[#422D10] dark:text-[#FBBF24]">
                    Pinned
                  </span>
                )}
                {task.label && <span>{task.label}</span>}
                {task.status === 'doing' && (
                  <span className="rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309] dark:bg-[#422D10] dark:text-[#FBBF24]">
                    Doing
                  </span>
                )}
                {task.subtasks.length > 0 && (
                  <span className="tabular-nums">
                    {completedSteps}/{task.subtasks.length} steps
                  </span>
                )}
                {task.reminderTime && (
                  <span
                    className={`inline-flex items-center gap-0.5 ${
                      reminderDue ? 'font-semibold text-[#EA5332]' : ''
                    }`}
                  >
                    <Bell className="h-3 w-3" />
                    <span>{formatTime12Label(task.reminderTime)}</span>
                  </span>
                )}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Desktop Hover Icons (Edit / Comment / More) + Mobile Visible ... Trigger */}
      <div className="relative flex shrink-0 items-center gap-0.5">
        <div
          className={`hidden items-center gap-0.5 transition-opacity sm:flex ${
            menuOpen
              ? 'opacity-100'
              : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              closeMenu();
              onOpenDetail(task);
            }}
            data-testid={`task-edit-${task.id}`}
            aria-label={`Edit "${task.title}"`}
            title="Edit"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#EFECE6] hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#333333] dark:hover:text-white"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              closeMenu();
              onOpenComment(task);
            }}
            data-testid={`task-comment-${task.id}`}
            aria-label={`Comment on "${task.title}"`}
            title="Comment"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#EFECE6] hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#333333] dark:hover:text-white"
          >
            <MessageSquare className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (menuOpen) closeMenu();
              else openMenu();
            }}
            data-testid={`task-more-desktop-${task.id}`}
            aria-label={`More actions for "${task.title}"`}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            title="More actions"
            className={`flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#EFECE6] hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#333333] dark:hover:text-white ${
              menuOpen ? 'bg-[#EFECE6] text-[#1F1F1F] dark:bg-[#333333] dark:text-white' : ''
            }`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>

        {/* Always reachable mobile ... button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (menuOpen) closeMenu();
            else openMenu();
          }}
          data-testid={`task-more-mobile-${task.id}`}
          aria-label={`More actions for "${task.title}"`}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EFECE6] hover:text-[#1F1F1F] sm:hidden dark:text-[#999999] dark:hover:bg-[#333333] dark:hover:text-white"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {/* Responsive More Menu (Desktop Dropdown / Mobile Bottom Sheet) */}
        {menuOpen && (
          <>
            <div
              onClick={(e) => {
                e.stopPropagation();
                closeMenu();
              }}
              aria-hidden="true"
              className="fixed inset-0 z-40 bg-black/40 sm:hidden"
            />
            <div
              role="menu"
              aria-label={`Actions for ${task.title}`}
              data-testid={`task-more-menu-${task.id}`}
              onClick={(e) => e.stopPropagation()}
              className="fixed inset-x-3 bottom-3 z-50 max-h-[80vh] overflow-y-auto rounded-2xl border border-[#E6E1DA] bg-white p-1.5 shadow-2xl dark:border-[#343434] dark:bg-[#222222] sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-1 sm:w-64 sm:max-h-[440px] sm:rounded-xl sm:shadow-xl"
            >
              {panel === 'main' && (
                <div className="space-y-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      onOpenDetail(task);
                    }}
                    className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <Edit3 className="h-3.5 w-3.5 text-[#6B7280] dark:text-[#999999]" />
                    <span>Edit</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      closeMenu();
                      onGoToProject(task.category);
                    }}
                    className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <span className="flex items-center gap-2.5">
                      <ArrowRight className="h-3.5 w-3.5 text-[#6B7280] dark:text-[#999999]" />
                      <span>Go to project</span>
                    </span>
                    <span className="truncate text-[11px] text-[#6B7280] dark:text-[#999999]">
                      #{task.category}
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDraftDate(task.dueDate ?? getLocalDateString());
                      setDraftTime(task.dueTime ?? '');
                      setDraftTimeError(null);
                      setPanel('date');
                    }}
                    className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <span className="flex items-center gap-2.5">
                      <Calendar className="h-3.5 w-3.5 text-[#16A34A]" />
                      <span>Date</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  </button>

                  {/* Priority (hover or click expands inline quick flags) */}
                  <div
                    onMouseEnter={() => {
                      inlineExpandByClickRef.current = false;
                      setInlineExpand('priority');
                    }}
                    className="rounded-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setInlineExpand((prev) => {
                          if (prev === 'priority' && inlineExpandByClickRef.current) {
                            inlineExpandByClickRef.current = false;
                            return null;
                          }
                          inlineExpandByClickRef.current = true;
                          return 'priority';
                        });
                      }}
                      className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                    >
                      <span className="flex items-center gap-2.5">
                        <Flag className="h-3.5 w-3.5 text-[#F59E0B]" />
                        <span>Priority</span>
                      </span>
                      <span className="text-[11px] text-[#6B7280] dark:text-[#999999]">
                        {PRIORITY_MENU_OPTIONS.find((p) => p.value === task.priority)?.label.split(' ')[0]}
                      </span>
                    </button>
                    {inlineExpand === 'priority' && (
                      <div className="mx-2 mb-1 grid grid-cols-4 gap-1 rounded-lg bg-[#FAF7F3] p-1 dark:bg-[#1A1A1A]">
                        {PRIORITY_MENU_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              void onQuickUpdate(task, { priority: opt.value });
                              closeMenu();
                            }}
                            className={`flex min-h-[30px] items-center justify-center gap-1 rounded-md text-[11px] font-semibold transition-colors ${
                              task.priority === opt.value
                                ? 'bg-white shadow-xs dark:bg-[#2C2C2C]'
                                : 'hover:bg-white/70 dark:hover:bg-[#262626]'
                            }`}
                            style={{ color: opt.color }}
                          >
                            {opt.label.split(' ')[0]}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDraftDate(task.dueDate ?? getLocalDateString());
                      setDraftTime(task.dueTime ?? '');
                      setDraftTimeError(null);
                      setPanel('deadline');
                    }}
                    className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <span className="flex items-center gap-2.5">
                      <CalendarClock className="h-3.5 w-3.5 text-[#6366F1]" />
                      <span>Deadline</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDraftReminderTime(task.reminderTime ?? task.dueTime ?? '');
                      setDraftReminderError(null);
                      setPanel('reminders');
                    }}
                    className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <span className="flex items-center gap-2.5">
                      <Bell className="h-3.5 w-3.5 text-[#EA5332]" />
                      <span>Reminders</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  </button>

                  {/* Move to (hover or click expands inline project list for <= 2-3 click move) */}
                  <div
                    onMouseEnter={() => {
                      inlineExpandByClickRef.current = false;
                      setInlineExpand('move');
                    }}
                    className="rounded-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={`task-menu-move-${task.id}`}
                      onClick={() => {
                        setInlineExpand((prev) => {
                          if (prev === 'move' && inlineExpandByClickRef.current) {
                            inlineExpandByClickRef.current = false;
                            return null;
                          }
                          inlineExpandByClickRef.current = true;
                          return 'move';
                        });
                      }}
                      className="flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                    >
                      <span className="flex items-center gap-2.5">
                        <FolderInput className="h-3.5 w-3.5 text-[#6B7280] dark:text-[#999999]" />
                        <span>Move to</span>
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                    </button>
                    {inlineExpand === 'move' && (
                      <div
                        data-testid={`task-move-options-${task.id}`}
                        className="mx-1.5 mb-1 space-y-0.5 rounded-lg bg-[#FAF7F3] p-1 dark:bg-[#1A1A1A]"
                      >
                        {PROJECT_OPTIONS.map((proj) => (
                          <button
                            key={proj}
                            type="button"
                            onClick={() => {
                              void onQuickUpdate(task, { category: proj });
                              closeMenu();
                            }}
                            className="flex min-h-[32px] w-full items-center justify-between rounded-md px-2 text-left text-xs font-medium text-[#1F1F1F] hover:bg-white dark:text-white dark:hover:bg-[#2C2C2C]"
                          >
                            <span>{proj}</span>
                            {task.category === proj && (
                              <Check className="h-3.5 w-3.5 text-[var(--dwp-accent)]" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`task-menu-duplicate-${task.id}`}
                    onClick={() => {
                      closeMenu();
                      onDuplicate(task);
                    }}
                    className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <Copy className="h-3.5 w-3.5 text-[#6B7280] dark:text-[#999999]" />
                    <span>Duplicate</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`task-menu-copy-${task.id}`}
                    onClick={() => {
                      closeMenu();
                      onCopyTask(task);
                    }}
                    className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium text-[#1F1F1F] hover:bg-[#FBF6F0] dark:text-white dark:hover:bg-[#2E2E2E]"
                  >
                    <ClipboardCopy className="h-3.5 w-3.5 text-[#6B7280] dark:text-[#999999]" />
                    <span>Copy</span>
                  </button>

                  <div className="my-1 border-t border-[#EFECE6] dark:border-[#323232]" />

                  <button
                    type="button"
                    role="menuitem"
                    data-testid={`task-menu-delete-${task.id}`}
                    onClick={() => setPanel('deleteConfirm')}
                    className="flex min-h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-semibold text-[#EA5332] hover:bg-[#FEF2F2] dark:hover:bg-[#3A1E1E]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              )}

              {(panel === 'date' || panel === 'deadline') && (
                <div className="space-y-2.5 p-2">
                  <div className="flex items-center gap-1.5 border-b border-[#EFECE6] pb-1.5 dark:border-[#323232]">
                    <button
                      type="button"
                      onClick={() => setPanel('main')}
                      aria-label="Back to actions"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#CCCCCC] dark:hover:bg-[#2E2E2E]"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="text-xs font-bold text-[#1F1F1F] dark:text-white">
                      {panel === 'deadline' ? 'Deadline' : 'Schedule date & time'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => setDraftDate(todayStr)}
                      className="min-h-[30px] rounded-md border border-[#E6E1DA] bg-[#FAF7F3] text-[11px] font-medium text-[#1F1F1F] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#1B1B1B] dark:text-white"
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftDate(getRelativeOffsetDate(1))}
                      className="min-h-[30px] rounded-md border border-[#E6E1DA] bg-[#FAF7F3] text-[11px] font-medium text-[#1F1F1F] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#1B1B1B] dark:text-white"
                    >
                      Tomorrow
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftDate('');
                        setDraftTime('');
                      }}
                      className="min-h-[30px] rounded-md border border-[#E6E1DA] bg-[#FAF7F3] text-[11px] font-medium text-[#6B7280] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#1B1B1B] dark:text-[#CCCCCC]"
                    >
                      No date
                    </button>
                  </div>

                  <SegmentedDateInput
                    value={draftDate}
                    onChange={setDraftDate}
                    ariaLabel="Task due date"
                  />
                  <SegmentedTimeInput
                    value={draftTime}
                    onChange={setDraftTime}
                    onErrorChange={setDraftTimeError}
                    ariaLabel="Task due time"
                  />

                  <div className="flex justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setPanel('main')}
                      className="min-h-[32px] rounded-md px-2.5 text-xs font-medium text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#CCCCCC]"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(draftTimeError)}
                      onClick={handleSaveSchedulePanel}
                      className={`min-h-[32px] rounded-md px-3 text-xs font-semibold ${
                        draftTimeError
                          ? 'cursor-not-allowed bg-[#E5E7EB] text-[#9CA3AF]'
                          : 'bg-[var(--dwp-accent)] text-white hover:bg-[var(--dwp-accent-hover)]'
                      }`}
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {panel === 'reminders' && (
                <div className="space-y-2.5 p-2">
                  <div className="flex items-center gap-1.5 border-b border-[#EFECE6] pb-1.5 dark:border-[#323232]">
                    <button
                      type="button"
                      onClick={() => setPanel('main')}
                      aria-label="Back to actions"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#CCCCCC] dark:hover:bg-[#2E2E2E]"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="text-xs font-bold text-[#1F1F1F] dark:text-white">
                      Reminder time
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {task.dueTime && (
                      <button
                        type="button"
                        onClick={() => setDraftReminderTime(task.dueTime ?? '')}
                        className="min-h-[30px] rounded-md border border-[#E6E1DA] bg-[#FAF7F3] px-2 text-[11px] font-medium text-[#1F1F1F] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#1B1B1B] dark:text-white"
                      >
                        At due time
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDraftReminderTime('09:00')}
                      className="min-h-[30px] rounded-md border border-[#E6E1DA] bg-[#FAF7F3] px-2 text-[11px] font-medium text-[#1F1F1F] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#1B1B1B] dark:text-white"
                    >
                      9:00 AM
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraftReminderTime('')}
                      className="min-h-[30px] rounded-md border border-[#E6E1DA] bg-[#FAF7F3] px-2 text-[11px] font-medium text-[#6B7280] hover:bg-[#EFECE6] dark:border-[#343434] dark:bg-[#1B1B1B] dark:text-[#CCCCCC]"
                    >
                      Clear
                    </button>
                  </div>

                  <SegmentedTimeInput
                    value={draftReminderTime}
                    onChange={setDraftReminderTime}
                    onErrorChange={setDraftReminderError}
                    ariaLabel="Reminder time"
                  />

                  <div className="flex justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setPanel('main')}
                      className="min-h-[32px] rounded-md px-2.5 text-xs font-medium text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#CCCCCC]"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(draftReminderError)}
                      onClick={handleSaveReminderPanel}
                      className={`min-h-[32px] rounded-md px-3 text-xs font-semibold ${
                        draftReminderError
                          ? 'cursor-not-allowed bg-[#E5E7EB] text-[#9CA3AF]'
                          : 'bg-[var(--dwp-accent)] text-white hover:bg-[var(--dwp-accent-hover)]'
                      }`}
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {panel === 'deleteConfirm' && (
                <div className="space-y-2.5 p-2.5">
                  <p className="text-xs font-semibold text-[#1F1F1F] dark:text-white">
                    Delete &ldquo;{task.title}&rdquo;?
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#999999]">
                    This removes the task from your workspace permanently.
                  </p>
                  <div className="flex justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setPanel('main')}
                      className="min-h-[34px] rounded-md px-3 text-xs font-medium text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#CCCCCC] dark:hover:bg-[#2E2E2E]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid={`task-menu-confirm-delete-${task.id}`}
                      onClick={() => {
                        closeMenu();
                        onDelete(task);
                      }}
                      className="min-h-[34px] rounded-md bg-[#EA5332] px-3 text-xs font-semibold text-white hover:bg-[#D44626]"
                    >
                      Confirm delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
