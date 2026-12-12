import { CalendarDays, Columns3, List, X } from 'lucide-react';
import type {
  Category,
  DisplayLayout,
  DoneFilter,
  Priority,
  SortBy,
} from '../types/task';

interface DisplayPopoverProps {
  open: boolean;
  layoutMode: DisplayLayout;
  sortBy: SortBy;
  category: 'All' | Category;
  priority: 'All' | Priority;
  doneFilter: DoneFilter;
  showStatusFilter?: boolean;
  showLayoutSwitcher?: boolean;
  onChangeLayout: (layout: DisplayLayout) => void;
  onChangeSort: (sort: SortBy) => void;
  onChangeCategory: (cat: 'All' | Category) => void;
  onChangePriority: (pri: 'All' | Priority) => void;
  onChangeDoneFilter: (done: DoneFilter) => void;
  onResetFilters: () => void;
  onClose: () => void;
}

const CATEGORIES: Array<'All' | Category> = [
  'All',
  'Inbox',
  'Getting Started',
  'Work',
  'School',
  'Personal',
  'Errand',
];

const PRIORITIES: Array<{ value: 'All' | Priority; label: string }> = [
  { value: 'All', label: 'All' },
  { value: 'High', label: 'P1 (High)' },
  { value: 'Medium', label: 'P2 (Medium)' },
  { value: 'Low', label: 'P3 (Low)' },
  { value: 'None', label: 'P4 (None)' },
];

export function DisplayPopover({
  open,
  layoutMode,
  sortBy,
  category,
  priority,
  doneFilter,
  showStatusFilter = false,
  showLayoutSwitcher = true,
  onChangeLayout,
  onChangeSort,
  onChangeCategory,
  onChangePriority,
  onChangeDoneFilter,
  onResetFilters,
  onClose,
}: DisplayPopoverProps) {
  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/35 sm:bg-transparent"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Display options"
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border border-[#E6E1DA] bg-white shadow-xl dark:border-[#343434] dark:bg-[#242424] sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-full sm:mt-1.5 sm:max-h-none sm:w-[290px] sm:rounded-xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#EFECE6] px-4 py-3 dark:border-[#2C2C2C] sm:border-b-0 sm:pb-2 sm:pt-3.5">
          <span className="text-sm font-semibold text-[#1F1F1F] dark:text-white">Display</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onResetFilters}
              className="text-xs font-medium text-[var(--dwp-accent)] hover:underline"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close display options"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999] dark:hover:bg-[#333333]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pt-1 sm:pb-4">
          {/* Layout Switcher */}
          {showLayoutSwitcher && (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                Layout
              </p>
              <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-[#FBF6F0] p-1 dark:bg-[#1E1E1E]">
                <button
                  type="button"
                  data-testid="display-layout-list"
                  onClick={() => onChangeLayout('list')}
                  className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                    layoutMode === 'list'
                      ? 'bg-white text-[#1F1F1F] shadow-xs dark:bg-[#303030] dark:text-white'
                      : 'text-[#6B7280] dark:text-[#999999]'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>List</span>
                </button>
                <button
                  type="button"
                  data-testid="display-layout-board"
                  onClick={() => onChangeLayout('board')}
                  className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                    layoutMode === 'board'
                      ? 'bg-white text-[#1F1F1F] shadow-xs dark:bg-[#303030] dark:text-white'
                      : 'text-[#6B7280] dark:text-[#999999]'
                  }`}
                >
                  <Columns3 className="h-3.5 w-3.5" />
                  <span>Board</span>
                </button>
                <button
                  type="button"
                  data-testid="display-layout-calendar"
                  onClick={() => onChangeLayout('calendar')}
                  className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                    layoutMode === 'calendar'
                      ? 'bg-white text-[#1F1F1F] shadow-xs dark:bg-[#303030] dark:text-white'
                      : 'text-[#6B7280] dark:text-[#999999]'
                  }`}
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  <span>Calendar</span>
                </button>
              </div>
            </div>
          )}

          {/* Sort */}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">Sort</p>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { value: 'dueDate', label: 'Due date' },
                  { value: 'priority', label: 'Priority' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeSort(opt.value)}
                  className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                    sortBy === opt.value
                      ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent-wash)] text-[var(--dwp-accent)]'
                      : 'border-[#E6E1DA] text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:text-white dark:hover:bg-[#2F2F2F]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Filter: Status (Search mode only) */}
          {showStatusFilter && (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                Status
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { value: 'all', label: 'All' },
                    { value: 'not_done', label: 'Incomplete' },
                    { value: 'done', label: 'Completed' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChangeDoneFilter(opt.value)}
                    className={`min-h-[34px] rounded-lg border px-2 text-xs font-medium transition-colors ${
                      doneFilter === opt.value
                        ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent-wash)] text-[var(--dwp-accent)]'
                        : 'border-[#E6E1DA] text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:text-white dark:hover:bg-[#2F2F2F]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Filter: Project */}
          <div>
            <label
              htmlFor="display-project-filter"
              className="mb-1.5 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
            >
              Project
            </label>
            <select
              id="display-project-filter"
              value={category}
              onChange={(e) => onChangeCategory(e.target.value as 'All' | Category)}
              className="min-h-[36px] w-full rounded-lg border border-[#E6E1DA] bg-white px-2.5 text-xs font-medium text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'All' ? 'All projects' : cat}
                </option>
              ))}
            </select>
          </div>

          {/* Filter: Priority */}
          <div>
            <label
              htmlFor="display-priority-filter"
              className="mb-1.5 block text-xs font-semibold text-[#6B7280] dark:text-[#999999]"
            >
              Priority
            </label>
            <select
              id="display-priority-filter"
              value={priority}
              onChange={(e) => onChangePriority(e.target.value as 'All' | Priority)}
              className="min-h-[36px] w-full rounded-lg border border-[#E6E1DA] bg-white px-2.5 text-xs font-medium text-[#1F1F1F] outline-none focus:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
            >
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </>
  );
}
