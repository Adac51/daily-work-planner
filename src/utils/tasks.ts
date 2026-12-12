import type {
  Category,
  DoneFilter,
  PlannerView,
  Priority,
  SortBy,
  Task,
} from '../types/task';

export const PRIORITY_WEIGHT: Record<Priority, number> = {
  High: 0,
  Medium: 1,
  Low: 2,
  None: 3,
};

export interface FilterOptions {
  view: PlannerView;
  category: 'All' | Category;
  priority: 'All' | Priority;
  doneFilter: DoneFilter;
  search: string;
  sortBy: SortBy;
}

export function getLocalDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLocalTimeString(now: Date = new Date()): string {
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function parseClockReferenceDate(todayStr: string, currentTimeStr: string): Date {
  const [y, m, d] = todayStr.split('-').map(Number);
  const [hh, mm] = currentTimeStr.split(':').map(Number);
  return new Date(y || 2000, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
}

export function isTaskOverdue(task: Task, now: Date = new Date()): boolean {
  if (task.status === 'done') return false;
  if (!task.dueDate) return false;

  const today = getLocalDateString(now);
  if (task.dueDate < today) {
    return true;
  }
  if (task.dueDate === today && task.dueTime) {
    const currentTime = getLocalTimeString(now);
    return task.dueTime < currentTime;
  }
  return false;
}

export function isReminderDue(task: Task, now: Date = new Date()): boolean {
  if (task.status === 'done') return false;
  if (!task.reminderTime) return false;

  const today = getLocalDateString(now);
  const effectiveDate = task.dueDate ?? today;

  if (effectiveDate < today) {
    return true;
  }
  if (effectiveDate === today) {
    return getLocalTimeString(now) >= task.reminderTime;
  }
  return false;
}

export function isTodayScopeTask(task: Task, now: Date = new Date()): boolean {
  const today = getLocalDateString(now);
  if (!task.dueDate) return false;
  if (task.dueDate === today) return true;
  if (task.dueDate < today && task.status !== 'done') {
    return true;
  }
  return false;
}

export function getTodayProgress(tasks: Task[], now: Date = new Date()): {
  doneCount: number;
  totalCount: number;
  percent: number;
} {
  const today = getLocalDateString(now);
  const todaysTasks = tasks.filter((task) => task.dueDate === today);
  const totalCount = todaysTasks.length;
  const doneCount = todaysTasks.filter((task) => task.status === 'done').length;
  const percent = totalCount === 0 ? 0 : Math.round((doneCount / totalCount) * 100);
  return { doneCount, totalCount, percent };
}

export function formatTaskCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'task' : 'tasks'}`;
}

export function formatScheduledCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'task scheduled' : 'tasks scheduled'}`;
}

export function formatTodayProgressLabel(doneCount: number, totalCount: number): string {
  const noun = totalCount === 1 ? 'task' : 'tasks';
  return `${doneCount} of ${totalCount} ${noun} done today`;
}

export function matchesSearch(task: Task, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;
  if (task.title.toLowerCase().includes(query)) return true;
  if (task.notes.toLowerCase().includes(query)) return true;
  if (task.category.toLowerCase().includes(query)) return true;
  if (task.priority.toLowerCase().includes(query)) return true;
  if (task.label && task.label.toLowerCase().includes(query)) return true;
  return task.subtasks.some((st) => st.title.toLowerCase().includes(query));
}

export function matchesFilters(task: Task, options: FilterOptions): boolean {
  if (options.category !== 'All' && task.category !== options.category) {
    return false;
  }
  if (options.priority !== 'All' && task.priority !== options.priority) {
    return false;
  }
  if (options.doneFilter === 'done' && task.status !== 'done') {
    return false;
  }
  if (options.doneFilter === 'not_done' && task.status === 'done') {
    return false;
  }
  if (!matchesSearch(task, options.search)) {
    return false;
  }
  return true;
}

export function matchesView(task: Task, view: PlannerView, now: Date = new Date()): boolean {
  const today = getLocalDateString(now);

  if (view === 'myDay') {
    return task.dueDate === today;
  }

  if (view === 'today') {
    return task.dueDate === today || (Boolean(task.dueDate) && task.dueDate! < today && task.status !== 'done');
  }

  if (view === 'upcoming') {
    return Boolean(task.dueDate && task.dueDate > today);
  }

  if (view === 'inbox') {
    // Inbox overview displays all active workspace tasks across Overdue, Today, Upcoming, and Unsorted
    return true;
  }

  if (view === 'completed') {
    return task.status === 'done';
  }

  // 'all', 'board', and 'calendar' expose all matching tasks
  return true;
}

export interface InboxSections {
  overdue: Task[];
  today: Task[];
  upcoming: Task[];
  unsorted: Task[];
  completed: Task[];
}

export function partitionInboxTasks(tasks: Task[], todayStr: string): InboxSections {
  const overdue: Task[] = [];
  const today: Task[] = [];
  const upcoming: Task[] = [];
  const unsorted: Task[] = [];
  const completed: Task[] = [];

  for (const task of tasks) {
    if (task.status === 'done') {
      completed.push(task);
    } else if (task.dueDate && task.dueDate < todayStr) {
      overdue.push(task);
    } else if (task.dueDate === todayStr) {
      today.push(task);
    } else if (task.dueDate && task.dueDate > todayStr) {
      upcoming.push(task);
    } else {
      unsorted.push(task);
    }
  }

  return { overdue, today, upcoming, unsorted, completed };
}

function compareDueDateTime(a: Task, b: Task): number {
  const aDate = a.dueDate ?? '9999-12-31';
  const bDate = b.dueDate ?? '9999-12-31';
  if (aDate !== bDate) {
    return aDate.localeCompare(bDate);
  }
  const aHasTime = a.dueTime !== null;
  const bHasTime = b.dueTime !== null;
  if (aHasTime !== bHasTime) {
    return aHasTime ? -1 : 1;
  }
  const aTime = a.dueTime ?? '';
  const bTime = b.dueTime ?? '';
  if (aTime !== bTime) {
    return aTime.localeCompare(bTime);
  }
  const aCreated = a.createdAt || '';
  const bCreated = b.createdAt || '';
  if (aCreated !== bCreated) {
    return aCreated.localeCompare(bCreated);
  }
  return PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
}

export function sortTasks(
  tasks: Task[],
  sortBy: SortBy,
  view: PlannerView,
  _now: Date = new Date()
): Task[] {
  return [...tasks].sort((a, b) => {
    if (view === 'completed') {
      const aUpdated = a.updatedAt || a.createdAt || '';
      const bUpdated = b.updatedAt || b.createdAt || '';
      if (aUpdated !== bUpdated) {
        return bUpdated.localeCompare(aUpdated);
      }
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }

    // Completed tasks always sit last across list views (Board already separates by column)
    if (view !== 'board') {
      const aDone = a.status === 'done';
      const bDone = b.status === 'done';
      if (aDone !== bDone) {
        return aDone ? 1 : -1;
      }
    }

    if (sortBy === 'priority' && view !== 'inbox') {
      const weightDiff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority];
      if (weightDiff !== 0) return weightDiff;
      return compareDueDateTime(a, b);
    }

    return compareDueDateTime(a, b);
  });
}

export function splitMyDayTasks(sortedMyDayTasks: Task[]): {
  focusTasks: Task[];
  otherTasks: Task[];
} {
  return {
    focusTasks: sortedMyDayTasks.slice(0, 3),
    otherTasks: sortedMyDayTasks.slice(3),
  };
}

export function filterAndSortTasks(
  tasks: Task[],
  options: FilterOptions,
  now: Date = new Date()
): Task[] {
  const filtered = tasks.filter(
    (task) => matchesView(task, options.view, now) && matchesFilters(task, options)
  );
  return sortTasks(filtered, options.sortBy, options.view, now);
}

export function formatDueLabel(
  dueDate: string | null,
  dueTime: string | null,
  now: Date = new Date()
): string {
  if (!dueDate && !dueTime) return 'No due date';

  const today = getLocalDateString(now);
  const tomorrowDate = new Date(now);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = getLocalDateString(tomorrowDate);

  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = getLocalDateString(yesterdayDate);

  let datePart = '';
  if (dueDate === today) {
    datePart = 'Today';
  } else if (dueDate === tomorrow) {
    datePart = 'Tomorrow';
  } else if (dueDate === yesterday) {
    datePart = 'Yesterday';
  } else if (dueDate) {
    const [year, month, day] = dueDate.split('-').map(Number);
    const parsed = new Date(year, (month ?? 1) - 1, day ?? 1);
    datePart = parsed.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  }

  let timePart = '';
  if (dueTime) {
    const [hStr, mStr] = dueTime.split(':');
    const hour = Number(hStr);
    const minute = Number(mStr);
    if (!Number.isNaN(hour) && !Number.isNaN(minute)) {
      const period = hour >= 12 ? 'PM' : 'AM';
      const displayHour = hour % 12 === 0 ? 12 : hour % 12;
      timePart = `${displayHour}:${String(minute).padStart(2, '0')} ${period}`;
    }
  }

  if (datePart && timePart) return `${datePart} at ${timePart}`;
  return datePart || timePart;
}

export function formatShortDueChip(
  dueDate: string | null,
  dueTime: string | null,
  now: Date = new Date()
): string {
  if (!dueDate && !dueTime) return '';
  const today = getLocalDateString(now);
  const tomorrowDate = new Date(now);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = getLocalDateString(tomorrowDate);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = getLocalDateString(yesterdayDate);

  let datePart = '';
  if (dueDate === today) datePart = 'Today';
  else if (dueDate === tomorrow) datePart = 'Tomorrow';
  else if (dueDate === yesterday) datePart = 'Yesterday';
  else if (dueDate) {
    const [year, month, day] = dueDate.split('-').map(Number);
    const parsed = new Date(year, (month ?? 1) - 1, day ?? 1, 12, 0, 0);
    datePart = parsed.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  }

  let timePart = '';
  if (dueTime) {
    const [hStr, mStr] = dueTime.split(':');
    const hour = Number(hStr);
    const minute = Number(mStr);
    if (!Number.isNaN(hour) && !Number.isNaN(minute)) {
      const period = hour >= 12 ? 'PM' : 'AM';
      const displayHour = hour % 12 === 0 ? 12 : hour % 12;
      timePart = minute === 0 ? `${displayHour} ${period}` : `${displayHour}:${String(minute).padStart(2, '0')} ${period}`;
    }
  }

  if (datePart && timePart) return `${datePart} ${timePart}`;
  return datePart || timePart;
}
