import type { Category, DoneFilter, PlannerView, Priority, SortBy } from '../types/task.ts';

export const ALL_TASKS_PAGE_SIZE = 20;

const VALID_VIEWS = new Set<PlannerView>([
  'myDay',
  'today',
  'upcoming',
  'inbox',
  'all',
  'board',
  'calendar',
  'completed',
]);
const VALID_CATEGORIES = new Set<Category>([
  'Inbox',
  'Getting Started',
  'Work',
  'School',
  'Personal',
  'Errand',
]);
const VALID_PRIORITIES = new Set<Priority>(['High', 'Medium', 'Low', 'None']);
const VALID_DONE_FILTERS = new Set<DoneFilter>(['all', 'not_done', 'done']);
const VALID_SORT_BY = new Set<SortBy>(['dueDate', 'priority']);

export interface ParsedTaskQuery {
  view: PlannerView;
  clientDate: string;
  yesterdayCutoffIso: string;
  page: number;
  pageSize: number;
  sortBy: SortBy;
  category: Category | null;
  priority: Priority | null;
  doneFilter: DoneFilter;
  searchPattern: string | null;
  startDate: string | null;
  endDate: string | null;
  isBackupExport: boolean;
}

function sanitizeDateParam(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function computeYesterdayCutoffIso(clientDate: string): string {
  const [y, m, d] = clientDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) - 1, 0, 0, 0, 0));
  return dt.toISOString();
}

export function getMonthQueryRange(year: number, monthIndex: number): {
  startDate: string;
  endDate: string;
} {
  const firstOfMonth = new Date(year, monthIndex, 1, 12, 0, 0);
  const startOffset = firstOfMonth.getDay();
  const gridStart = new Date(year, monthIndex, 1 - startOffset, 12, 0, 0);
  const gridEnd = new Date(gridStart);
  gridEnd.setDate(gridStart.getDate() + 41);

  const fmt = (dt: Date) => {
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  };

  return {
    startDate: fmt(gridStart),
    endDate: fmt(gridEnd),
  };
}

export function parseTaskQueryParams(searchParams: URLSearchParams): ParsedTaskQuery {
  const rawView = searchParams.get('view') as PlannerView | null;
  const view: PlannerView = rawView && VALID_VIEWS.has(rawView) ? rawView : 'today';

  const fallbackToday = new Date().toISOString().slice(0, 10);
  const clientDate = sanitizeDateParam(searchParams.get('clientDate')) ?? fallbackToday;
  const yesterdayCutoffIso = computeYesterdayCutoffIso(clientDate);

  const parsedPage = Number.parseInt(searchParams.get('page') || '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const isBackupExport = searchParams.get('export') === 'backup';
  const parsedLimit = Number.parseInt(
    searchParams.get('limit') || String(ALL_TASKS_PAGE_SIZE),
    10
  );
  const maxLimit = isBackupExport ? 2000 : 100;
  const pageSize = isBackupExport
    ? maxLimit
    : Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? Math.min(100, parsedLimit)
      : ALL_TASKS_PAGE_SIZE;

  const rawSortBy = searchParams.get('sortBy') as SortBy | null;
  const sortBy: SortBy = rawSortBy && VALID_SORT_BY.has(rawSortBy) ? rawSortBy : 'dueDate';

  const rawCategory = searchParams.get('category') as Category | null;
  const category = rawCategory && VALID_CATEGORIES.has(rawCategory) ? rawCategory : null;

  const rawPriority = searchParams.get('priority') as Priority | null;
  const priority = rawPriority && VALID_PRIORITIES.has(rawPriority) ? rawPriority : null;

  const rawDoneFilter = searchParams.get('doneFilter') as DoneFilter | null;
  const doneFilter: DoneFilter =
    rawDoneFilter && VALID_DONE_FILTERS.has(rawDoneFilter) ? rawDoneFilter : 'all';

  const rawSearch = (searchParams.get('search') || '').trim().slice(0, 120).toLowerCase();
  const escapedSearch = rawSearch.replace(/[%_\\]/g, (ch) => `\\${ch}`);
  const searchPattern = escapedSearch ? `%${escapedSearch}%` : null;

  const startDate = sanitizeDateParam(searchParams.get('startDate'));
  const endDate = sanitizeDateParam(searchParams.get('endDate'));

  return {
    view,
    clientDate,
    yesterdayCutoffIso,
    page,
    pageSize,
    sortBy,
    category,
    priority,
    doneFilter,
    searchPattern,
    startDate,
    endDate,
    isBackupExport,
  };
}
