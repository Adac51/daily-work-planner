import {
  AlertTriangle,
  Bell,
  Calendar,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Columns3,
  Hash,
  Inbox,
  Layers,
  Menu,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearSessionToken,
  signOut,
  syncBackendSessionWithFirebaseUser,
} from './api/authApi';
import {
  createTask,
  deleteTask,
  deleteTaskPhoto,
  fetchAllTasksForBackup,
  fetchTasks,
  type PaginatedTasksResponse,
  UnauthorizedError,
  updateTask,
} from './api/plannerApi';
import {
  fetchSettings,
  fetchSharedReminderStates,
  postSharedReminderAction,
  saveSettings,
} from './api/syncApi';
import { AuthScreen, type AuthMode } from './components/AuthScreen';
import { BoardView } from './components/BoardView';
import { CalendarView } from './components/CalendarView';
import { DisplayPopover } from './components/DisplayPopover';
import { EmptyZeroState } from './components/EmptyZeroState';
import { HelpModal } from './components/HelpModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PhotoLightboxModal } from './components/PhotoLightboxModal';
import { QuickAddComposer } from './components/QuickAddComposer';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TaskFormModal } from './components/TaskFormModal';
import { TaskRow } from './components/TaskRow';
import { UpcomingView } from './components/UpcomingView';
import { firebaseAuth } from './lib/firebase';
import type { AuthUser } from './types/auth';
import type {
  Category,
  DisplayLayout,
  PlannerView,
  SidebarCounts,
  Task,
  TaskInput,
} from './types/task';
import { formatTime12Label } from './utils/dateTimeInput';
import { mergeSharedReminderStates, selectVisibleInAppReminders } from './utils/reminderSync';
import {
  buildReminderKey,
  playAlarmCycle,
  unlockReminderAudio,
} from './utils/sound';
import {
  DEFAULT_USER_SETTINGS,
  formatDatabaseWriteError,
  getViewLayoutKey,
  resolveEffectiveDarkMode,
  resolveViewLayout,
  type UserSettings,
} from './utils/syncErrors';
import { ALL_TASKS_PAGE_SIZE, getMonthQueryRange } from './utils/taskQuery';
import {
  filterAndSortTasks,
  formatTaskCountLabel,
  formatTodayProgressLabel,
  getLocalDateString,
  getTodayProgress,
  matchesFilters,
  matchesView,
  partitionInboxTasks,
  sortTasks,
  type FilterOptions,
} from './utils/tasks';

const INITIAL_FILTERS: FilterOptions = {
  view: 'inbox',
  category: 'All',
  priority: 'All',
  doneFilter: 'all',
  search: '',
  sortBy: 'dueDate',
};

const EMPTY_ALL_PAGE: PaginatedTasksResponse = {
  tasks: [],
  totalCount: 0,
  page: 1,
  pageSize: ALL_TASKS_PAGE_SIZE,
  hasMore: false,
};

const INITIAL_COUNTS: SidebarCounts = {
  inboxCount: 0,
  todayCount: 0,
  todayDoneCount: 0,
  todayTotalCount: 0,
  overdueCount: 0,
  upcomingCount: 0,
  projectCounts: {
    Inbox: 0,
    'Getting Started': 0,
    Work: 0,
    School: 0,
    Personal: 0,
    Errand: 0,
  },
};

const UI_HINT_STORAGE_KEY = 'dwp_ui_hint';

interface UiThemeHint {
  themeMode?: UserSettings['themeMode'];
  themePalette?: UserSettings['themePalette'];
  signedIn?: boolean;
}

interface UndoCompleteToast {
  id: number;
  task: Task;
  previousStatus: Task['status'];
  spawnedRecurringTaskId: string | null;
  message: string;
}

function readUiThemeHint(): UiThemeHint | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(UI_HINT_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as UiThemeHint;
  } catch {
    return null;
  }
}

function writeUiThemeHint(hint: UiThemeHint): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(UI_HINT_STORAGE_KEY, JSON.stringify(hint));
  } catch {
    // ignore storage quota errors
  }
}

function areCountsEqual(a: SidebarCounts, b: SidebarCounts): boolean {
  if (
    a.inboxCount !== b.inboxCount ||
    a.todayCount !== b.todayCount ||
    (a.todayDoneCount ?? 0) !== (b.todayDoneCount ?? 0) ||
    (a.todayTotalCount ?? 0) !== (b.todayTotalCount ?? 0) ||
    a.overdueCount !== b.overdueCount ||
    a.upcomingCount !== b.upcomingCount
  ) {
    return false;
  }
  const keys = Object.keys(a.projectCounts) as Category[];
  for (const key of keys) {
    if ((a.projectCounts[key] ?? 0) !== (b.projectCounts[key] ?? 0)) {
      return false;
    }
  }
  return true;
}

function adjustSidebarCountsForTask(
  counts: SidebarCounts,
  task: Task,
  delta: 1 | -1,
  todayStr: string
): SidebarCounts {
  const next: SidebarCounts = {
    ...counts,
    projectCounts: { ...counts.projectCounts },
  };
  if (task.dueDate === todayStr) {
    next.todayTotalCount = Math.max(0, (next.todayTotalCount ?? 0) + delta);
    if (task.status === 'done') {
      next.todayDoneCount = Math.max(0, (next.todayDoneCount ?? 0) + delta);
    }
  }
  if (task.status === 'done') return next;
  next.inboxCount = Math.max(0, next.inboxCount + delta);
  next.projectCounts[task.category] = Math.max(
    0,
    (next.projectCounts[task.category] ?? 0) + delta
  );
  if (task.dueDate === todayStr) {
    next.todayCount = Math.max(0, next.todayCount + delta);
  } else if (task.dueDate && task.dueDate < todayStr) {
    next.overdueCount = Math.max(0, next.overdueCount + delta);
  } else if (task.dueDate && task.dueDate > todayStr) {
    next.upcomingCount = Math.max(0, next.upcomingCount + delta);
  }
  return next;
}

function adjustSidebarCountsOnToggleDone(
  counts: SidebarCounts,
  task: Task,
  nextStatus: Task['status'],
  todayStr: string
): SidebarCounts {
  const delta: 1 | -1 = nextStatus === 'done' ? -1 : 1;
  const next: SidebarCounts = {
    ...counts,
    projectCounts: { ...counts.projectCounts },
  };
  next.inboxCount = Math.max(0, next.inboxCount + delta);
  next.projectCounts[task.category] = Math.max(
    0,
    (next.projectCounts[task.category] ?? 0) + delta
  );
  if (task.dueDate === todayStr) {
    next.todayCount = Math.max(0, next.todayCount + delta);
    next.todayDoneCount = Math.max(
      0,
      (next.todayDoneCount ?? 0) + (nextStatus === 'done' ? 1 : -1)
    );
  } else if (task.dueDate && task.dueDate < todayStr) {
    next.overdueCount = Math.max(0, next.overdueCount + delta);
  } else if (task.dueDate && task.dueDate > todayStr) {
    next.upcomingCount = Math.max(0, next.upcomingCount + delta);
  }
  return next;
}

function mergeTaskIntoList(list: Task[], updated: Task): Task[] {
  const exists = list.some((t) => t.id === updated.id);
  if (!exists) return [...list, updated];
  return list.map((t) => (t.id === updated.id ? updated : t));
}

function replaceTaskInList(list: Task[], targetId: string, replacement: Task): Task[] {
  let replaced = false;
  const next = list.map((t) => {
    if (t.id === targetId) {
      replaced = true;
      return replacement;
    }
    return t;
  });
  return replaced ? next : [...next, replacement];
}

function buildViewCacheKey(
  view: PlannerView,
  filters: FilterOptions,
  year: number,
  month: number,
  effectiveDoneFilter: FilterOptions['doneFilter'],
  layoutLimit = ALL_TASKS_PAGE_SIZE
): string {
  if (view === 'calendar') return `calendar:${year}-${month}`;
  if (view === 'completed') {
    return `completed:${filters.category}:${filters.priority}`;
  }
  if (view === 'all' || view === 'inbox') {
    return `${view}:${filters.category}:${filters.priority}:${effectiveDoneFilter}:${filters.sortBy}:${filters.search.trim()}:${layoutLimit}`;
  }
  return `${view}:${filters.sortBy}`;
}

function parseCacheKeyView(key: string): { view: PlannerView; category: 'All' | Category } {
  const parts = key.split(':');
  const view = (parts[0] as PlannerView) || 'today';
  const category =
    view === 'all' || view === 'inbox' || view === 'completed'
      ? ((parts[1] as 'All' | Category) || 'All')
      : 'All';
  return { view, category };
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [authError, setAuthError] = useState<string | null>(null);

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [settingsReady, setSettingsReady] = useState(false);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [allPageMeta, setAllPageMeta] = useState<PaginatedTasksResponse>(EMPTY_ALL_PAGE);
  const [sidebarCounts, setSidebarCounts] = useState<SidebarCounts>(INITIAL_COUNTS);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [filters, setFilters] = useState<FilterOptions>(INITIAL_FILTERS);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [inlineComposerOpen, setInlineComposerOpen] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('theme');
  const [helpOpen, setHelpOpen] = useState(false);

  const [now, setNow] = useState<Date>(() => new Date());
  const [calendarYear, setCalendarYear] = useState<number>(() => new Date().getFullYear());
  const [calendarMonth, setCalendarMonth] = useState<number>(() => new Date().getMonth());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string>(() =>
    getLocalDateString()
  );

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [recurringNotice, setRecurringNotice] = useState<{
    message: string;
    taskId: string;
  } | null>(null);
  const [undoToast, setUndoToast] = useState<UndoCompleteToast | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [modalInitialDueDate, setModalInitialDueDate] = useState<string | null>(null);
  const [modalFocusSection, setModalFocusSection] = useState<'title' | 'notes'>('title');
  const [lightboxTask, setLightboxTask] = useState<Task | null>(null);

  const [dismissedReminderKeys, setDismissedReminderKeys] = useState<Record<string, boolean>>({});
  const [reminderPopoverOpen, setReminderPopoverOpen] = useState(false);

  const firedReminderKeysRef = useRef<Set<string>>(new Set());
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);
  const activeUserIdRef = useRef<string | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  const filtersRef = useRef<FilterOptions>(filters);
  const settingsRef = useRef<UserSettings>(settings);
  const searchOpenRef = useRef<boolean>(searchOpen);
  const settingsOpenRef = useRef<boolean>(settingsOpen);
  const calendarMonthRef = useRef({ year: calendarYear, month: calendarMonth });
  const viewCacheRef = useRef<Record<string, { tasks: Task[]; meta: PaginatedTasksResponse }>>({});
  const syncInFlightRef = useRef(false);
  const initialBootSettledRef = useRef(false);
  const pendingMutationsRef = useRef(0);
  const quickAddQueueRef = useRef<Promise<void>>(Promise.resolve());
  const optimisticSeqRef = useRef(0);
  const undoTimerRef = useRef<number | null>(null);
  const undoSeqRef = useRef(0);

  const clearUndoTimer = useCallback(() => {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, []);

  const showUndoToast = useCallback(
    (toast: UndoCompleteToast) => {
      clearUndoTimer();
      setUndoToast(toast);
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast((prev) => (prev?.id === toast.id ? null : prev));
        undoTimerRef.current = null;
      }, 6500);
    },
    [clearUndoTimer]
  );

  useEffect(() => {
    return () => clearUndoTimer();
  }, [clearUndoTimer]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    searchOpenRef.current = searchOpen;
  }, [searchOpen]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    calendarMonthRef.current = { year: calendarYear, month: calendarMonth };
  }, [calendarYear, calendarMonth]);

  const applyApiCounts = useCallback((counts?: SidebarCounts) => {
    if (!counts) return;
    setSidebarCounts((prev) => (areCountsEqual(prev, counts) ? prev : counts));
  }, []);

  // Apply themeMode ('light' | 'dark' | 'system') & palette CSS variables to <html>
  useEffect(() => {
    // Keep pre-paint script's .dark/palette state intact until initial auth resolves
    if (authChecking) return;

    const media =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const applyTheme = () => {
      const root = document.documentElement;
      if (!user) {
        root.classList.remove('dark');
        root.dataset.palette = 'daily';
        root.style.backgroundColor = '#FEFDFC';
        writeUiThemeHint({ themeMode: 'light', themePalette: 'daily', signedIn: false });
        return;
      }
      const effectiveDark = resolveEffectiveDarkMode(
        settings.themeMode,
        media ? media.matches : false
      );
      const palette = settings.themePalette || 'daily';
      root.classList.toggle('dark', effectiveDark);
      root.dataset.palette = palette;
      root.style.backgroundColor = effectiveDark ? '#1E1E1E' : '#FEFDFC';
      writeUiThemeHint({
        themeMode: effectiveDark ? 'dark' : 'light',
        themePalette: palette,
        signedIn: true,
      });
    };

    applyTheme();
    if (media) {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
  }, [authChecking, user, settings.themeMode, settings.themePalette]);

  // Load tasks from Netlify Database strictly for the signed-in user and requested view
  const loadTasksForView = useCallback(
    async (
      view: PlannerView,
      opts?: {
        page?: number;
        append?: boolean;
        silent?: boolean;
        searchOverride?: string;
        categoryOverride?: 'All' | Category;
        signal?: AbortSignal;
      }
    ) => {
      if (!activeUserIdRef.current) return;
      const isAppend = Boolean(opts?.append);
      const isSilent = Boolean(opts?.silent);
      const activeFilters = filtersRef.current;
      const isSearching = searchOpenRef.current;
      const effectiveView = isSearching ? 'all' : view;
      const effectiveFilters: FilterOptions = {
        ...activeFilters,
        category: opts?.categoryOverride ?? activeFilters.category,
        search: opts?.searchOverride ?? activeFilters.search,
      };
      const effectiveDoneFilter: FilterOptions['doneFilter'] =
        effectiveView === 'completed'
          ? 'done'
          : isSearching
            ? effectiveFilters.doneFilter
            : 'not_done';
      const resolvedLayout = isSearching
        ? 'list'
        : resolveViewLayout(
            settingsRef.current.preferences,
            effectiveView,
            effectiveFilters.category
          );
      const effectiveLimit =
        effectiveView === 'all' && resolvedLayout !== 'list' ? 100 : ALL_TASKS_PAGE_SIZE;

      const cacheKey = buildViewCacheKey(
        effectiveView,
        effectiveFilters,
        calendarMonthRef.current.year,
        calendarMonthRef.current.month,
        effectiveDoneFilter,
        effectiveLimit
      );
      const cached = !isAppend ? viewCacheRef.current[cacheKey] : undefined;

      if (isAppend) {
        setLoadingMore(true);
      } else if (!isSilent) {
        if (cached) {
          setTasks(cached.tasks);
          setAllPageMeta(cached.meta);
          setLoadingTasks(false);
        } else {
          setLoadingTasks(true);
        }
      }

      try {
        const pageNum = opts?.page ?? 1;
        const monthRange =
          effectiveView === 'calendar'
            ? getMonthQueryRange(calendarMonthRef.current.year, calendarMonthRef.current.month)
            : undefined;

        const res = await fetchTasks({
          view: effectiveView,
          page: pageNum,
          limit: effectiveLimit,
          sortBy: effectiveFilters.sortBy,
          category: effectiveFilters.category,
          priority: effectiveFilters.priority,
          doneFilter: effectiveDoneFilter,
          search: effectiveFilters.search,
          startDate: monthRange?.startDate,
          endDate: monthRange?.endDate,
          signal: opts?.signal,
        });

        if (isSilent && pendingMutationsRef.current > 0) {
          return;
        }
        applyApiCounts(res.counts);
        setAllPageMeta(res);
        setTasks((prev) => {
          let nextTasks: Task[];
          if (isAppend) {
            const seen = new Set(prev.map((t) => t.id));
            nextTasks = [...prev, ...res.tasks.filter((t) => !seen.has(t.id))];
          } else {
            nextTasks = res.tasks;
          }
          viewCacheRef.current[cacheKey] = { tasks: nextTasks, meta: res };
          if (isSilent && JSON.stringify(prev) === JSON.stringify(nextTasks)) {
            return prev;
          }
          return nextTasks;
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (err instanceof UnauthorizedError) {
          setUser(null);
          return;
        }
        if (!isSilent) {
          setErrorBanner(
            err instanceof Error ? err.message : 'Could not load tasks from Netlify Database.'
          );
        }
      } finally {
        if (isAppend) {
          setLoadingMore(false);
        } else if (!isSilent) {
          setLoadingTasks(false);
        }
      }
    },
    [applyApiCounts]
  );

  // Firebase Auth listener subscribed ONCE -> Exchange for Netlify Database session -> Load settings FIRST -> Load Inbox
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      if (!fbUser) {
        initialBootSettledRef.current = true;
        activeUserIdRef.current = null;
        viewCacheRef.current = {};
        clearSessionToken();
        clearUndoTimer();
        setUndoToast(null);
        setUser(null);
        setTasks([]);
        setAllPageMeta(EMPTY_ALL_PAGE);
        setSidebarCounts(INITIAL_COUNTS);
        setSettings(DEFAULT_USER_SETTINGS);
        setSettingsReady(false);
        setDismissedReminderKeys({});
        setRecurringNotice(null);
        setActionNotice(null);
        setFilters(INITIAL_FILTERS);
        setLoadingTasks(false);
        setAuthChecking(false);
        return;
      }

      try {
        if (!initialBootSettledRef.current && !userRef.current) {
          setAuthChecking(true);
        }
        setAuthError(null);
        const authedUser = await syncBackendSessionWithFirebaseUser(fbUser);
        activeUserIdRef.current = authedUser.id;
        console.info(
          `[DailyWorkPlanner] Signed in UID: ${authedUser.id} | Source of truth: Netlify Database (/api/tasks, /api/settings)`
        );

        const loadedSettings = await fetchSettings();
        settingsRef.current = loadedSettings;
        setSettings(loadedSettings);
        setFilters((prev) => ({ ...prev, sortBy: loadedSettings.sortBy }));
        setSettingsReady(true);
        setUser(authedUser);
        initialBootSettledRef.current = true;
        setAuthChecking(false);

        await Promise.all([
          loadTasksForView(filtersRef.current.view),
          fetchSharedReminderStates()
            .then((states) => {
              const merged = mergeSharedReminderStates(states);
              setDismissedReminderKeys(merged.dismissedKeys);
            })
            .catch(() => {}),
        ]);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not connect to your Netlify Database account.';
        if (!userRef.current) {
          setAuthError(msg);
        } else {
          setErrorBanner(msg);
        }
        initialBootSettledRef.current = true;
        setAuthChecking(false);
      }
    });

    return () => unsubscribe();
  }, [loadTasksForView, clearUndoTimer]);

  // 3-second polling sync when tab is visible/active + immediate re-sync on focus/reconnect
  useEffect(() => {
    if (!user || !settingsReady) return;

    const runSyncTick = async () => {
      if (document.visibilityState !== 'visible') return;
      if (syncInFlightRef.current || pendingMutationsRef.current > 0) return;
      syncInFlightRef.current = true;
      try {
        await Promise.all([
          loadTasksForView(filtersRef.current.view, { silent: true }),
          fetchSettings()
            .then((latest) => {
              if (settingsOpenRef.current) return;
              setSettings((prev) =>
                JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest
              );
            })
            .catch(() => {}),
          fetchSharedReminderStates()
            .then((states) => {
              const merged = mergeSharedReminderStates(states);
              setDismissedReminderKeys((prev) =>
                JSON.stringify(prev) === JSON.stringify(merged.dismissedKeys)
                  ? prev
                  : merged.dismissedKeys
              );
            })
            .catch(() => {}),
        ]);
      } finally {
        syncInFlightRef.current = false;
      }
    };

    const intervalId = window.setInterval(() => {
      void runSyncTick();
    }, 3000);

    const handleFocusOrOnline = () => {
      void runSyncTick();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runSyncTick();
      }
    };

    window.addEventListener('focus', handleFocusOrOnline);
    window.addEventListener('online', handleFocusOrOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocusOrOnline);
      window.removeEventListener('online', handleFocusOrOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user, settingsReady, loadTasksForView]);

  // Clock ticker for overdue & reminder checks
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  const activeLayout: DisplayLayout = useMemo(() => {
    if (searchOpen) return 'list';
    return resolveViewLayout(settings.preferences, filters.view, filters.category);
  }, [searchOpen, settings.preferences, filters.view, filters.category]);

  // Re-fetch when view, layout, sort, filters, or debounced search change
  useEffect(() => {
    if (!user || !settingsReady) return;
    if (searchOpen) {
      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      const timer = window.setTimeout(() => {
        void loadTasksForView('all', {
          page: 1,
          silent: true,
          signal: controller.signal,
        }).then(() => {
          if (seq !== searchSeqRef.current) return;
        });
      }, 200);
      return () => {
        window.clearTimeout(timer);
        controller.abort();
      };
    }

    void loadTasksForView(filters.view, { page: 1 });
  }, [
    user,
    settingsReady,
    searchOpen,
    filters.view,
    activeLayout,
    filters.sortBy,
    filters.category,
    filters.priority,
    filters.doneFilter,
    filters.search,
    calendarYear,
    calendarMonth,
    loadTasksForView,
  ]);

  // Auto-clean stale recurring notice if the spawned task was deleted or completed
  useEffect(() => {
    if (!recurringNotice) return;
    const stillExists = tasks.some(
      (t) => t.id === recurringNotice.taskId && t.status !== 'done'
    );
    if (!stillExists) {
      setRecurringNotice(null);
    }
  }, [tasks, recurringNotice]);

  // Single-trigger reminders while app is open (NO looping alarm, NO Snooze loop)
  const visibleReminders = useMemo(
    () => selectVisibleInAppReminders(tasks, now, dismissedReminderKeys),
    [tasks, now, dismissedReminderKeys]
  );

  const activeReminderKeySet = useMemo(
    () => new Set(visibleReminders.map((r) => r.reminderKey)),
    [visibleReminders]
  );

  useEffect(() => {
    if (!user || visibleReminders.length === 0) return;
    let shouldPlay = false;
    for (const item of visibleReminders) {
      if (!firedReminderKeysRef.current.has(item.reminderKey)) {
        firedReminderKeysRef.current.add(item.reminderKey);
        shouldPlay = true;
      }
    }
    if (shouldPlay && settings.soundEnabled) {
      void playAlarmCycle();
    }
  }, [user, visibleReminders, settings.soundEnabled]);

  const todayStr = getLocalDateString(now);

  // Derived view lists
  const visibleTasks = useMemo(() => {
    if (searchOpen) {
      const matching = tasks.filter((t) =>
        matchesFilters(t, { ...filters, view: 'all', doneFilter: filters.doneFilter })
      );
      return sortTasks(matching, filters.sortBy, 'all', now);
    }
    if (filters.view === 'completed') {
      const matching = tasks.filter((t) =>
        matchesFilters(t, { ...filters, view: 'completed', doneFilter: 'done' })
      );
      return sortTasks(matching, filters.sortBy, 'completed', now);
    }
    return filterAndSortTasks(
      tasks,
      { ...filters, doneFilter: 'not_done' },
      now
    );
  }, [tasks, filters, searchOpen, now]);

  const todayProgress = useMemo(() => {
    if (
      typeof sidebarCounts.todayDoneCount === 'number' &&
      typeof sidebarCounts.todayTotalCount === 'number'
    ) {
      const totalCount = sidebarCounts.todayTotalCount;
      const doneCount = Math.min(totalCount, sidebarCounts.todayDoneCount);
      const percent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
      return { doneCount, totalCount, percent };
    }
    return getTodayProgress(tasks, now);
  }, [sidebarCounts.todayDoneCount, sidebarCounts.todayTotalCount, tasks, now]);
  const inboxSections = useMemo(() => {
    if (filters.view !== 'inbox' || searchOpen) {
      return null;
    }
    return partitionInboxTasks(visibleTasks, todayStr);
  }, [filters.view, searchOpen, visibleTasks, todayStr]);

  const { focusTasks, overdueTasks, todaySectionTasks } = useMemo(() => {
    if (filters.view !== 'today' || searchOpen) {
      return {
        focusTasks: [] as Task[],
        overdueTasks: [] as Task[],
        todaySectionTasks: visibleTasks,
      };
    }
    const pinned = visibleTasks.filter((t) => t.isFocus && t.status !== 'done').slice(0, 3);
    const overdue = visibleTasks.filter(
      (t) => Boolean(t.dueDate && t.dueDate < todayStr && t.status !== 'done')
    );
    const todayItems = visibleTasks.filter((t) => t.dueDate === todayStr);
    // Keep pinned tasks inside BOTH Top 3 Focus and their chronological section below with a Pinned badge
    return {
      focusTasks: pinned,
      overdueTasks: overdue,
      todaySectionTasks: todayItems,
    };
  }, [filters.view, searchOpen, visibleTasks, todayStr]);

  // Handlers
  const handleSelectView = (view: PlannerView, projectFilter: 'All' | Category = 'All') => {
    setSearchOpen(false);
    setInlineComposerOpen(false);
    setFilters((prev) => ({
      ...prev,
      view,
      category: projectFilter,
      search: '',
    }));
  };

  const handleOpenSearch = () => {
    setSearchOpen(true);
    setInlineComposerOpen(false);
  };

  const handleCloseSearch = () => {
    setSearchOpen(false);
    setFilters((prev) => ({ ...prev, search: '' }));
  };

  const handleSaveSettings = async (next: UserSettings) => {
    pendingMutationsRef.current += 1;
    try {
      const saved = await saveSettings({
        themeMode: next.themeMode,
        themePalette: next.themePalette,
        darkMode: next.darkMode,
        soundEnabled: next.soundEnabled,
        sortBy: next.sortBy,
        preferences: next.preferences,
      });
      settingsRef.current = saved;
      setSettings(saved);
      setFilters((prev) => ({ ...prev, sortBy: saved.sortBy }));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
    }
  };

  const handleDownloadBackup = async () => {
    if (!user) return;
    const allTasks = await fetchAllTasksForBackup();
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'Daily Work Planner',
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
      },
      settings,
      tasks: allTasks,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = `daily-work-planner-backup-${getLocalDateString()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const upsertTaskInCaches = (task: Task, replaceId?: string) => {
    const refNow = new Date();
    for (const key of Object.keys(viewCacheRef.current)) {
      const entry = viewCacheRef.current[key];
      if (!entry) continue;
      const { view, category } = parseCacheKeyView(key);
      const statusMatches =
        view === 'completed' ? task.status === 'done' : task.status !== 'done';
      const belongs =
        statusMatches &&
        matchesView(task, view, refNow) &&
        (category === 'All' || task.category === category);
      let nextTasks = entry.tasks;
      if (replaceId) {
        nextTasks = nextTasks.filter((t) => t.id !== replaceId);
      }
      nextTasks = belongs
        ? mergeTaskIntoList(nextTasks, task)
        : nextTasks.filter((t) => t.id !== task.id);
      viewCacheRef.current[key] = {
        ...entry,
        tasks: nextTasks,
      };
    }
  };

  const purgeTaskFromCaches = (taskId: string) => {
    for (const key of Object.keys(viewCacheRef.current)) {
      const entry = viewCacheRef.current[key];
      if (!entry) continue;
      viewCacheRef.current[key] = {
        ...entry,
        tasks: entry.tasks.filter((t) => t.id !== taskId),
      };
    }
  };

  const handleQuickAddSave = (input: TaskInput) => {
    unlockReminderAudio();
    setErrorBanner(null);

    const seq = ++optimisticSeqRef.current;
    const tempId = `optimistic-${seq}`;
    const monotonicIso = new Date(Date.now() + seq).toISOString();
    const optimisticTask: Task = {
      id: tempId,
      title: input.title,
      notes: input.notes ?? '',
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null,
      reminderTime: input.reminderTime ?? null,
      repeat: input.repeat ?? 'none',
      isFocus: Boolean(input.isFocus),
      recurrenceSpawned: false,
      priority: input.priority ?? 'None',
      category: input.category ?? 'Inbox',
      label: input.label ?? null,
      status: input.status ?? 'todo',
      subtasks: (input.subtasks ?? []).map((st, idx) => ({
        id: st.id || `opt-st-${seq}-${idx}`,
        title: st.title,
        done: Boolean(st.done),
      })),
      photoKey: input.photoKey ?? null,
      photoMime: input.photoMime ?? null,
      photoUrl: input.photoUrl ?? null,
      createdAt: monotonicIso,
      updatedAt: monotonicIso,
    };

    const currentToday = getLocalDateString();
    setTasks((prev) => mergeTaskIntoList(prev, optimisticTask));
    upsertTaskInCaches(optimisticTask);
    setSidebarCounts((prev) => adjustSidebarCountsForTask(prev, optimisticTask, 1, currentToday));

    pendingMutationsRef.current += 1;
    quickAddQueueRef.current = quickAddQueueRef.current
      .then(async () => {
        const { task: created, counts } = await createTask(input);
        applyApiCounts(counts);
        setTasks((prev) => replaceTaskInList(prev, tempId, created));
        upsertTaskInCaches(created, tempId);
      })
      .catch((err) => {
        setTasks((prev) => prev.filter((t) => t.id !== tempId));
        purgeTaskFromCaches(tempId);
        setSidebarCounts((prev) =>
          adjustSidebarCountsForTask(prev, optimisticTask, -1, currentToday)
        );
        setErrorBanner(formatDatabaseWriteError(err));
      })
      .finally(() => {
        pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        if (pendingMutationsRef.current === 0) {
          void loadTasksForView(filtersRef.current.view, { silent: true });
        }
      });
  };

  const handleModalSave = async (input: TaskInput, editingTaskId: string | null) => {
    setErrorBanner(null);
    pendingMutationsRef.current += 1;
    try {
      if (editingTaskId) {
        const res = await updateTask(editingTaskId, input);
        applyApiCounts(res.counts);
        upsertTaskInCaches(res.task);
        if (
          !searchOpenRef.current &&
          filtersRef.current.view !== 'completed' &&
          res.task.status === 'done'
        ) {
          setTasks((prev) => prev.filter((t) => t.id !== res.task.id));
        } else if (
          !searchOpenRef.current &&
          filtersRef.current.view === 'completed' &&
          res.task.status !== 'done'
        ) {
          setTasks((prev) => prev.filter((t) => t.id !== res.task.id));
        } else {
          setTasks((prev) => mergeTaskIntoList(prev, res.task));
        }
        if (res.createdRecurringTask) {
          upsertTaskInCaches(res.createdRecurringTask);
          if (filtersRef.current.view !== 'completed') {
            setTasks((prev) => mergeTaskIntoList(prev, res.createdRecurringTask!));
          }
          setRecurringNotice({
            message: `Next recurring task scheduled: ${res.createdRecurringTask.title}`,
            taskId: res.createdRecurringTask.id,
          });
        }
      } else {
        const { task: created, counts } = await createTask(input);
        applyApiCounts(counts);
        upsertTaskInCaches(created);
        setTasks((prev) => mergeTaskIntoList(prev, created));
      }
    } catch (err) {
      const msg = formatDatabaseWriteError(err);
      setErrorBanner(msg);
      throw new Error(msg);
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      if (pendingMutationsRef.current === 0) {
        void loadTasksForView(filtersRef.current.view, { silent: true });
      }
    }
  };

  const handleToggleDone = async (task: Task) => {
    unlockReminderAudio();
    const previousStatus = task.status;
    const nextStatus: Task['status'] = previousStatus === 'done' ? 'todo' : 'done';
    const isCompleting = nextStatus === 'done';
    setErrorBanner(null);

    const optimisticUpdated: Task = {
      ...task,
      status: nextStatus,
      ...(isCompleting ? {} : { recurrenceSpawned: false }),
      updatedAt: new Date().toISOString(),
    };
    const currentToday = getLocalDateString();
    const shouldStayVisibleInList =
      searchOpenRef.current ||
      (filtersRef.current.view === 'completed' && isCompleting) ||
      (filtersRef.current.view !== 'completed' && !isCompleting);

    if (shouldStayVisibleInList) {
      setTasks((prev) => mergeTaskIntoList(prev, optimisticUpdated));
    } else {
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
    }
    upsertTaskInCaches(optimisticUpdated);
    setSidebarCounts((prev) =>
      adjustSidebarCountsOnToggleDone(prev, task, nextStatus, currentToday)
    );

    const toastId = ++undoSeqRef.current;
    if (isCompleting) {
      showUndoToast({
        id: toastId,
        task,
        previousStatus,
        spawnedRecurringTaskId: null,
        message: `Completed "${task.title}"`,
      });
    } else {
      clearUndoTimer();
      setUndoToast(null);
      setActionNotice(`Moved "${task.title}" back to active tasks.`);
      window.setTimeout(() => {
        setActionNotice((prev) =>
          prev === `Moved "${task.title}" back to active tasks.` ? null : prev
        );
      }, 3000);
    }

    pendingMutationsRef.current += 1;
    try {
      const res = await updateTask(
        task.id,
        isCompleting ? { status: 'done' } : { status: 'todo', recurrenceSpawned: false }
      );
      applyApiCounts(res.counts);
      upsertTaskInCaches(res.task);

      if (searchOpenRef.current) {
        setTasks((prev) => mergeTaskIntoList(prev, res.task));
      } else if (filtersRef.current.view === 'completed' && isCompleting) {
        setTasks((prev) => mergeTaskIntoList(prev, res.task));
      } else {
        setTasks((prev) => prev.filter((t) => t.id !== task.id));
      }

      if (res.createdRecurringTask) {
        upsertTaskInCaches(res.createdRecurringTask);
        if (
          filtersRef.current.view !== 'completed' &&
          matchesView(res.createdRecurringTask, filtersRef.current.view) &&
          (filtersRef.current.category === 'All' ||
            res.createdRecurringTask.category === filtersRef.current.category)
        ) {
          setTasks((prev) => mergeTaskIntoList(prev, res.createdRecurringTask!));
        }
        setUndoToast((prev) =>
          prev && prev.id === toastId
            ? {
                ...prev,
                spawnedRecurringTaskId: res.createdRecurringTask!.id,
                message: `Completed "${task.title}" · Next occurrence added`,
              }
            : prev
        );
      }
    } catch (err) {
      upsertTaskInCaches(task);
      setTasks((prev) => mergeTaskIntoList(prev, task));
      setSidebarCounts((prev) =>
        adjustSidebarCountsOnToggleDone(prev, task, previousStatus, currentToday)
      );
      if (isCompleting) {
        clearUndoTimer();
        setUndoToast((prev) => (prev?.id === toastId ? null : prev));
      }
      setErrorBanner(formatDatabaseWriteError(err));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      if (pendingMutationsRef.current === 0) {
        void loadTasksForView(filtersRef.current.view, { silent: true });
      }
    }
  };

  const handleUndoComplete = async (toast: UndoCompleteToast) => {
    clearUndoTimer();
    setUndoToast(null);
    setErrorBanner(null);

    const restoredTask: Task = {
      ...toast.task,
      status: toast.previousStatus,
      recurrenceSpawned: toast.spawnedRecurringTaskId
        ? false
        : toast.task.recurrenceSpawned,
      updatedAt: new Date().toISOString(),
    };
    const currentToday = getLocalDateString();

    upsertTaskInCaches(restoredTask);
    if (toast.spawnedRecurringTaskId) {
      purgeTaskFromCaches(toast.spawnedRecurringTaskId);
    }

    const activeViewNow = filtersRef.current.view;
    const activeCatNow = filtersRef.current.category;
    const belongsInCurrentView =
      searchOpenRef.current ||
      (activeViewNow !== 'completed' &&
        matchesView(restoredTask, activeViewNow) &&
        (activeCatNow === 'All' || restoredTask.category === activeCatNow));

    setTasks((prev) => {
      const withoutSpawned = toast.spawnedRecurringTaskId
        ? prev.filter((t) => t.id !== toast.spawnedRecurringTaskId)
        : prev;
      return belongsInCurrentView
        ? mergeTaskIntoList(withoutSpawned, restoredTask)
        : withoutSpawned.filter((t) => t.id !== restoredTask.id);
    });
    setSidebarCounts((prev) =>
      adjustSidebarCountsOnToggleDone(prev, toast.task, toast.previousStatus, currentToday)
    );

    pendingMutationsRef.current += 1;
    try {
      const res = await updateTask(toast.task.id, {
        status: toast.previousStatus,
        ...(toast.spawnedRecurringTaskId ? { recurrenceSpawned: false } : {}),
      });
      applyApiCounts(res.counts);
      upsertTaskInCaches(res.task);
      if (toast.spawnedRecurringTaskId) {
        const delRes = await deleteTask(toast.spawnedRecurringTaskId);
        applyApiCounts(delRes.counts);
        purgeTaskFromCaches(toast.spawnedRecurringTaskId);
      }
      if (belongsInCurrentView) {
        setTasks((prev) => mergeTaskIntoList(prev, res.task));
      }
    } catch (err) {
      setErrorBanner(formatDatabaseWriteError(err));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      if (pendingMutationsRef.current === 0) {
        void loadTasksForView(filtersRef.current.view, { silent: true });
      }
    }
  };

  const handleToggleFocus = async (task: Task) => {
    setErrorBanner(null);
    const optimisticUpdated: Task = {
      ...task,
      isFocus: !task.isFocus,
      updatedAt: new Date().toISOString(),
    };
    setTasks((prev) => mergeTaskIntoList(prev, optimisticUpdated));
    upsertTaskInCaches(optimisticUpdated);

    pendingMutationsRef.current += 1;
    try {
      const res = await updateTask(task.id, { isFocus: !task.isFocus });
      applyApiCounts(res.counts);
      upsertTaskInCaches(res.task);
      setTasks((prev) => mergeTaskIntoList(prev, res.task));
    } catch (err) {
      upsertTaskInCaches(task);
      setTasks((prev) => mergeTaskIntoList(prev, task));
      setErrorBanner(formatDatabaseWriteError(err));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
    }
  };

  const handleQuickUpdateTask = async (task: Task, patch: Partial<TaskInput>) => {
    setErrorBanner(null);
    const optimisticUpdated: Task = {
      ...task,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    const currentToday = getLocalDateString();
    setTasks((prev) => mergeTaskIntoList(prev, optimisticUpdated));
    upsertTaskInCaches(optimisticUpdated);
    setSidebarCounts((prev) => {
      const decremented = adjustSidebarCountsForTask(prev, task, -1, currentToday);
      return adjustSidebarCountsForTask(decremented, optimisticUpdated, 1, currentToday);
    });

    pendingMutationsRef.current += 1;
    try {
      const res = await updateTask(task.id, patch);
      applyApiCounts(res.counts);
      upsertTaskInCaches(res.task);
      setTasks((prev) => mergeTaskIntoList(prev, res.task));
    } catch (err) {
      upsertTaskInCaches(task);
      setTasks((prev) => mergeTaskIntoList(prev, task));
      setErrorBanner(formatDatabaseWriteError(err));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      if (pendingMutationsRef.current === 0) {
        void loadTasksForView(filtersRef.current.view, { silent: true });
      }
    }
  };

  const handleGoToProject = (category: Category) => {
    if (category === 'Inbox') {
      handleSelectView('inbox', 'All');
      return;
    }
    handleSelectView('all', category);
  };

  const handleOpenTaskDetail = (task: Task, focusSection: 'title' | 'notes' = 'title') => {
    setEditingTask(task);
    setModalFocusSection(focusSection);
    setModalOpen(true);
  };

  const handleCopyTask = (task: Task) => {
    const parts = [task.title];
    if (task.category) parts.push(`#${task.category}`);
    if (task.dueDate) {
      parts.push(task.dueTime ? `${task.dueDate} ${task.dueTime}` : task.dueDate);
    }
    if (task.notes) parts.push(`— ${task.notes}`);
    const summary = parts.join(' ');
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(summary).catch(() => {});
    }
    setActionNotice(`Copied "${task.title}" to clipboard.`);
    window.setTimeout(() => {
      setActionNotice((prev) =>
        prev === `Copied "${task.title}" to clipboard.` ? null : prev
      );
    }, 2500);
  };

  const handleDuplicate = async (task: Task) => {
    setErrorBanner(null);
    pendingMutationsRef.current += 1;
    try {
      const { task: created, counts } = await createTask({
        title: `${task.title} (copy)`,
        notes: task.notes,
        dueDate: task.dueDate,
        dueTime: task.dueTime,
        reminderTime: task.reminderTime,
        repeat: task.repeat,
        isFocus: false,
        priority: task.priority,
        category: task.category,
        label: task.label ?? null,
        status: 'todo',
        subtasks: task.subtasks.map((s) => ({ ...s, done: false })),
      });
      applyApiCounts(counts);
      upsertTaskInCaches(created);
      setTasks((prev) => mergeTaskIntoList(prev, created));
    } catch (err) {
      setErrorBanner(formatDatabaseWriteError(err));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      if (pendingMutationsRef.current === 0) {
        void loadTasksForView(filtersRef.current.view, { silent: true });
      }
    }
  };

  const handleDeleteTask = async (task: Task) => {
    setErrorBanner(null);
    const currentToday = getLocalDateString();
    purgeTaskFromCaches(task.id);
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    setSidebarCounts((prev) => adjustSidebarCountsForTask(prev, task, -1, currentToday));

    pendingMutationsRef.current += 1;
    try {
      const res = await deleteTask(task.id);
      applyApiCounts(res.counts);
      if (recurringNotice?.taskId === task.id) {
        setRecurringNotice(null);
      }
    } catch (err) {
      upsertTaskInCaches(task);
      setTasks((prev) => mergeTaskIntoList(prev, task));
      setErrorBanner(formatDatabaseWriteError(err));
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      if (pendingMutationsRef.current === 0) {
        void loadTasksForView(filtersRef.current.view, { silent: true });
      }
    }
  };

  const handleDeletePhoto = async (task: Task) => {
    if (!task.photoKey) return;
    setErrorBanner(null);
    try {
      await deleteTaskPhoto(task.photoKey);
      const res = await updateTask(task.id, {
        photoKey: null,
        photoMime: null,
        photoUrl: null,
      });
      upsertTaskInCaches(res.task);
      setTasks((prev) => mergeTaskIntoList(prev, res.task));
    } catch (err) {
      setErrorBanner(formatDatabaseWriteError(err));
    }
  };

  const handleDismissReminder = async (task: Task, reminderKey: string) => {
    setDismissedReminderKeys((prev) => ({ ...prev, [reminderKey]: true }));
    try {
      await postSharedReminderAction({
        reminderKey,
        taskId: task.id,
        action: 'dismissed',
      });
    } catch {
      // non-fatal
    }
  };

  const handleSignOut = async () => {
    await signOut();
    viewCacheRef.current = {};
    writeUiThemeHint({ themeMode: 'light', themePalette: 'daily', signedIn: false });
    clearUndoTimer();
    setUndoToast(null);
    setUser(null);
    setTasks([]);
    setAllPageMeta(EMPTY_ALL_PAGE);
    setSidebarCounts(INITIAL_COUNTS);
    setSettings(DEFAULT_USER_SETTINGS);
    setSettingsReady(false);
    setSettingsOpen(false);
    setFilters(INITIAL_FILTERS);
    setAuthMode('signin');
  };

  // Initial auth gate: render a dark/light themed workspace shell skeleton without "0 tasks" or white flash
  if (authChecking) {
    return (
      <div
        aria-busy="true"
        aria-label="Restoring workspace"
        className="flex min-h-screen bg-[var(--dwp-canvas-bg)] text-[#1F1F1F] dark:text-white"
      >
        <aside className="hidden h-screen w-[272px] shrink-0 border-r border-[#EFE9E0] bg-[var(--dwp-sidebar-bg)] p-4 dark:border-[#2A2A2A] lg:block">
          <div className="mb-5 flex items-center gap-2.5">
            <div className="h-7 w-7 animate-pulse rounded-full bg-[#EFE9E0] dark:bg-[#2A2A2A]" />
            <div className="h-4 w-28 animate-pulse rounded bg-[#EFE9E0] dark:bg-[#2A2A2A]" />
          </div>
          <div className="space-y-2.5">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-8 animate-pulse rounded-lg bg-[#EFE9E0]/70 dark:bg-[#242424]"
              />
            ))}
          </div>
        </aside>
        <main className="mx-auto w-full max-w-[780px] flex-1 px-4 py-12 sm:px-8">
          <div className="mb-6 h-6 w-28 animate-pulse rounded bg-[#EFE9E0] dark:bg-[#262626]" />
          <div className="space-y-3">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-12 animate-pulse rounded-lg bg-[#F5F1EB] dark:bg-[#262626]"
              />
            ))}
          </div>
        </main>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        mode={authMode}
        onModeChange={setAuthMode}
        externalError={authError}
        onClearExternalError={() => setAuthError(null)}
        onAuthenticated={() => {
          // Firebase onAuthStateChanged listener handles full session + settings + Today load
        }}
      />
    );
  }

  // Page heading metadata
  const getPageHeaderInfo = () => {
    if (searchOpen) {
      return {
        title: filters.search.trim() ? `Results for "${filters.search.trim()}"` : 'Search tasks',
        icon: Search,
      };
    }
    if (filters.view === 'today') return { title: 'Today', icon: Calendar };
    if (filters.view === 'upcoming') return { title: 'Upcoming', icon: CalendarRange };
    if (filters.view === 'board') return { title: 'Board', icon: Columns3 };
    if (filters.view === 'calendar') return { title: 'Calendar', icon: CalendarDays };
    if (filters.view === 'completed') return { title: 'Completed', icon: CheckCircle2 };
    if (filters.view === 'inbox') return { title: 'Inbox', icon: Inbox };
    if (filters.category !== 'All') return { title: filters.category, icon: Hash };
    return { title: 'All Tasks', icon: Layers };
  };

  const headerInfo = getPageHeaderInfo();
  const HeaderIcon = headerInfo.icon;

  const isUnfiltered = !searchOpen && filters.priority === 'All';

  let displayedCount: number;
  if (isUnfiltered && filters.view === 'today' && filters.category === 'All') {
    displayedCount = sidebarCounts.todayCount;
  } else if (isUnfiltered && filters.view === 'inbox' && filters.category === 'All') {
    displayedCount = sidebarCounts.inboxCount;
  } else if (isUnfiltered && filters.view === 'upcoming' && filters.category === 'All') {
    displayedCount = sidebarCounts.upcomingCount;
  } else if (isUnfiltered && filters.view === 'all' && filters.category !== 'All') {
    displayedCount = sidebarCounts.projectCounts[filters.category] ?? visibleTasks.length;
  } else if (
    (filters.view === 'all' || filters.view === 'completed') &&
    !searchOpen &&
    allPageMeta.hasMore
  ) {
    displayedCount = allPageMeta.totalCount;
  } else {
    displayedCount = visibleTasks.length;
  }

  return (
    <div className="flex min-h-screen bg-[var(--dwp-canvas-bg)] text-[#1F1F1F] dark:text-white">
      <Sidebar
        user={user}
        activeView={filters.view}
        selectedProject={filters.category}
        searchOpen={searchOpen}
        collapsed={settings.preferences.sidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        inboxCount={sidebarCounts.inboxCount}
        todayCount={sidebarCounts.todayCount}
        upcomingCount={sidebarCounts.upcomingCount}
        projectCounts={sidebarCounts.projectCounts}
        showUpcomingCount={settings.preferences.showUpcomingCount}
        hasActiveNotice={visibleReminders.length > 0}
        onSelectView={handleSelectView}
        onOpenSearch={handleOpenSearch}
        onQuickAdd={() => {
          setInlineComposerOpen(true);
        }}
        onOpenSettings={() => {
          setSettingsTab('theme');
          setSettingsOpen(true);
        }}
        onOpenHelp={() => setHelpOpen(true)}
        onToggleNotice={() => setReminderPopoverOpen((prev) => !prev)}
        onToggleCollapse={() => {
          void handleSaveSettings({
            ...settings,
            preferences: {
              ...settings.preferences,
              sidebarCollapsed: !settings.preferences.sidebarCollapsed,
            },
          });
        }}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onSignOut={handleSignOut}
      />

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Strip */}
        <header className="flex items-center justify-between gap-2 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open menu"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FBF6F0] lg:hidden dark:text-[#CCCCCC] dark:hover:bg-[#2A2A2A]"
            >
              <Menu className="h-5 w-5" />
            </button>

            {settings.preferences.sidebarCollapsed && (
              <button
                type="button"
                onClick={() => {
                  void handleSaveSettings({
                    ...settings,
                    preferences: { ...settings.preferences, sidebarCollapsed: false },
                  });
                }}
                aria-label="Expand sidebar"
                className="hidden h-9 w-9 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FBF6F0] lg:flex dark:text-[#CCCCCC] dark:hover:bg-[#2A2A2A]"
              >
                <PanelLeftOpen className="h-5 w-5" />
              </button>
            )}
          </div>

          <div className="relative flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDisplayOpen((prev) => !prev)}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-[#6B7280] hover:bg-[#FBF6F0] hover:text-[#1F1F1F] dark:text-[#CCCCCC] dark:hover:bg-[#2A2A2A] dark:hover:text-white"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Display</span>
            </button>

            <DisplayPopover
              open={displayOpen}
              layoutMode={activeLayout}
              sortBy={filters.sortBy}
              category={filters.category}
              priority={filters.priority}
              doneFilter={filters.doneFilter}
              showStatusFilter={searchOpen}
              showLayoutSwitcher={!searchOpen && filters.view !== 'completed'}
              onChangeLayout={(nextLayout) => {
                setDisplayOpen(false);
                if (filters.view === 'completed') return;
                if (filters.view === 'board' || filters.view === 'calendar') {
                  if (
                    (filters.view === 'board' && nextLayout === 'board') ||
                    (filters.view === 'calendar' && nextLayout === 'calendar')
                  ) {
                    return;
                  }
                  const targetView: PlannerView =
                    nextLayout === 'board'
                      ? 'board'
                      : nextLayout === 'calendar'
                        ? 'calendar'
                        : 'all';
                  const nextSettings: UserSettings = {
                    ...settings,
                    preferences: {
                      ...settings.preferences,
                      viewLayouts: {
                        ...settings.preferences.viewLayouts,
                        all: nextLayout,
                      },
                    },
                  };
                  settingsRef.current = nextSettings;
                  setSettings(nextSettings);
                  handleSelectView(targetView, filters.category);
                  void handleSaveSettings(nextSettings).catch((err) =>
                    setErrorBanner(formatDatabaseWriteError(err))
                  );
                  return;
                }
                const layoutKey = getViewLayoutKey(filters.view, filters.category);
                const nextSettings: UserSettings = {
                  ...settings,
                  preferences: {
                    ...settings.preferences,
                    viewLayouts: {
                      ...settings.preferences.viewLayouts,
                      [layoutKey]: nextLayout,
                    },
                  },
                };
                settingsRef.current = nextSettings;
                setSettings(nextSettings);
                void handleSaveSettings(nextSettings).catch((err) =>
                  setErrorBanner(formatDatabaseWriteError(err))
                );
              }}
              onChangeSort={(sortBy) => {
                setFilters((prev) => ({ ...prev, sortBy }));
                void handleSaveSettings({ ...settings, sortBy });
              }}
              onChangeCategory={(category) => setFilters((prev) => ({ ...prev, category }))}
              onChangePriority={(priority) => setFilters((prev) => ({ ...prev, priority }))}
              onChangeDoneFilter={(doneFilter) => setFilters((prev) => ({ ...prev, doneFilter }))}
              onResetFilters={() =>
                setFilters((prev) => ({
                  ...prev,
                  category: 'All',
                  priority: 'All',
                  doneFilter: 'all',
                }))
              }
              onClose={() => setDisplayOpen(false)}
            />
          </div>
        </header>

        {/* Centered Planner Column (700–800px for lists, wider 960px for 2-col Board) */}
        <main
          className={`mx-auto w-full flex-1 px-4 pb-16 sm:px-8 ${
            activeLayout === 'board' && !searchOpen ? 'max-w-[960px]' : 'max-w-[780px]'
          }`}
        >
          <div className="mb-4 space-y-2">
            <OfflineIndicator />

            {errorBanner && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-lg border border-[#EA5332]/40 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C] dark:bg-[#3A1E1E] dark:text-[#FECACA]"
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{errorBanner}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  aria-label="Dismiss error"
                  className="rounded p-1 hover:bg-black/5"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {actionNotice && (
              <div
                role="status"
                className="flex items-center justify-between gap-3 rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-3.5 py-2 text-xs font-medium text-[#15803D] dark:bg-[#172E1E] dark:text-[#86EFAC]"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{actionNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setActionNotice(null)}
                  aria-label="Dismiss status notice"
                  className="rounded p-1 hover:bg-black/5"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {recurringNotice && (
              <div
                role="status"
                className="flex items-center justify-between gap-3 rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-3.5 py-2 text-xs font-medium text-[#15803D] dark:bg-[#172E1E] dark:text-[#86EFAC]"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{recurringNotice.message}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setRecurringNotice(null)}
                  aria-label="Dismiss recurring notice"
                  className="rounded p-1 hover:bg-black/5"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Compact Web Reminder Chip (Single trigger, Dismiss only) */}
            {(visibleReminders.length > 0 || reminderPopoverOpen) && (
              <div className="space-y-1.5">
                {visibleReminders.map(({ task, reminderKey }) => (
                  <div
                    key={reminderKey}
                    data-testid={`reminder-chip-${task.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#EA5332]/35 bg-[#FDECE6] px-3.5 py-2 text-xs dark:bg-[#38211B]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Bell className="h-3.5 w-3.5 shrink-0 text-[#EA5332]" />
                      <span className="truncate font-semibold text-[#1F1F1F] dark:text-white">
                        {task.title}
                      </span>
                      <span className="shrink-0 text-[#6B7280] dark:text-[#CCCCCC]">
                        · Today {formatTime12Label(task.reminderTime)} · now
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDismissReminder(task, reminderKey)}
                      className="shrink-0 rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-[#1F1F1F] shadow-xs hover:bg-[#FAF7F3] dark:bg-[#242424] dark:text-white"
                    >
                      Dismiss
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Search Input Bar when Search mode is active */}
          {searchOpen && (
            <div className="mb-5 flex items-center gap-2 rounded-xl border border-[#E6E1DA] bg-white px-3.5 py-2 shadow-xs focus-within:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#242424]">
              <Search className="h-4 w-4 shrink-0 text-[#6B7280] dark:text-[#999999]" />
              <input
                type="text"
                autoFocus
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                placeholder="Search tasks, projects, notes, or labels..."
                aria-label="Search tasks"
                className="min-h-[30px] flex-1 bg-transparent text-sm text-[#1F1F1F] outline-none placeholder:text-[#9CA3AF] dark:text-white"
              />
              {filters.search && (
                <button
                  type="button"
                  onClick={() => setFilters((prev) => ({ ...prev, search: '' }))}
                  className="text-xs font-medium text-[#6B7280] hover:text-[#1F1F1F]"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={handleCloseSearch}
                aria-label="Close search"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F0EC] dark:text-[#999999]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Page Header (20px bold title + small red icon + count + Today progress bar) */}
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <div className="w-full">
              <div className="flex items-center gap-2">
                <HeaderIcon className="h-5 w-5 text-[var(--dwp-accent)]" aria-hidden="true" />
                <h1 className="text-[20px] font-bold tracking-tight text-[#1F1F1F] dark:text-white">
                  {headerInfo.title}
                </h1>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-[#6B7280] dark:text-[#999999]">
                {!loadingTasks && (
                  <>
                    <span className="tabular-nums">
                      {formatTaskCountLabel(displayedCount)}
                    </span>
                    {filters.view === 'today' && !searchOpen && todayProgress.totalCount > 0 && (
                      <>
                        <span>·</span>
                        <span data-testid="today-progress-label">
                          {formatTodayProgressLabel(
                            todayProgress.doneCount,
                            todayProgress.totalCount
                          )}
                        </span>
                        <div
                          role="progressbar"
                          aria-label="Today task completion progress"
                          aria-valuenow={todayProgress.percent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="h-1.5 w-32 overflow-hidden rounded-full bg-[#EFECE6] dark:bg-[#2F2F2F]"
                        >
                          <div
                            data-testid="today-progress-bar"
                            className="h-full rounded-full bg-[#16A34A] transition-all"
                            style={{ width: `${todayProgress.percent}%` }}
                          />
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Loading State (never flashes 0 tasks) */}
          {loadingTasks ? (
            <div className="space-y-3 py-6" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="h-12 animate-pulse rounded-lg bg-[#F5F1EB] dark:bg-[#262626]"
                />
              ))}
            </div>
          ) : activeLayout === 'board' && !searchOpen ? (
            <>
              <BoardView
                tasks={visibleTasks}
                todayStr={todayStr}
                activeReminderKeys={activeReminderKeySet}
                onToggleDone={handleToggleDone}
                onToggleFocus={handleToggleFocus}
                onOpenDetail={(task) => handleOpenTaskDetail(task, 'title')}
                onOpenComment={(task) => handleOpenTaskDetail(task, 'notes')}
                onGoToProject={handleGoToProject}
                onQuickUpdate={handleQuickUpdateTask}
                onDuplicate={handleDuplicate}
                onCopyTask={handleCopyTask}
                onDelete={handleDeleteTask}
                onViewPhoto={(task) => setLightboxTask(task)}
              />
              <div className="mt-4">
                {inlineComposerOpen ? (
                  <QuickAddComposer
                    defaultDate={filters.view === 'today' ? todayStr : null}
                    defaultCategory={filters.category === 'All' ? 'Inbox' : filters.category}
                    smartDateParsing={settings.preferences.smartDateParsing}
                    autoReminderAtTime={settings.preferences.autoReminders === 'at_time'}
                    onSave={handleQuickAddSave}
                    onCancel={() => setInlineComposerOpen(false)}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setInlineComposerOpen(true)}
                    className="inline-flex min-h-[38px] items-center gap-2 px-1 text-sm text-[#6B7280] hover:text-[var(--dwp-accent)] dark:text-[#999999]"
                  >
                    <Plus className="h-4 w-4 text-[var(--dwp-accent)]" />
                    <span>Add task</span>
                  </button>
                )}
              </div>
            </>
          ) : activeLayout === 'calendar' && !searchOpen ? (
            <CalendarView
              tasks={visibleTasks}
              now={now}
              todayStr={todayStr}
              activeReminderKeys={activeReminderKeySet}
              selectedDate={selectedCalendarDate}
              viewYear={calendarYear}
              viewMonth={calendarMonth}
              onSelectDate={setSelectedCalendarDate}
              onMonthChange={(y, m) => {
                setCalendarYear(y);
                setCalendarMonth(m);
              }}
              onAddTaskForDate={(dateStr) => {
                setEditingTask(null);
                setModalInitialDueDate(dateStr);
                setModalFocusSection('title');
                setModalOpen(true);
              }}
              onToggleDone={handleToggleDone}
              onToggleFocus={handleToggleFocus}
              onOpenDetail={(task) => handleOpenTaskDetail(task, 'title')}
              onOpenComment={(task) => handleOpenTaskDetail(task, 'notes')}
              onGoToProject={handleGoToProject}
              onQuickUpdate={handleQuickUpdateTask}
              onDuplicate={handleDuplicate}
              onCopyTask={handleCopyTask}
              onDelete={handleDeleteTask}
              onViewPhoto={(task) => setLightboxTask(task)}
            />
          ) : filters.view === 'upcoming' && !searchOpen ? (
            <UpcomingView
              tasks={visibleTasks}
              now={now}
              todayStr={todayStr}
              activeReminderKeys={activeReminderKeySet}
              smartDateParsing={settings.preferences.smartDateParsing}
              autoReminderAtTime={settings.preferences.autoReminders === 'at_time'}
              onQuickAddSave={handleQuickAddSave}
              onToggleDone={handleToggleDone}
              onToggleFocus={handleToggleFocus}
              onOpenDetail={(task) => handleOpenTaskDetail(task, 'title')}
              onOpenComment={(task) => handleOpenTaskDetail(task, 'notes')}
              onGoToProject={handleGoToProject}
              onQuickUpdate={handleQuickUpdateTask}
              onDuplicate={handleDuplicate}
              onCopyTask={handleCopyTask}
              onDelete={handleDeleteTask}
              onViewPhoto={(task) => setLightboxTask(task)}
            />
          ) : (
            /* List views: Inbox Overview / Today / All Tasks / Projects / Completed / Search */
            <div>
              {visibleTasks.length === 0 && !inlineComposerOpen ? (
                <EmptyZeroState
                  title={
                    searchOpen
                      ? 'No matching tasks found'
                      : filters.view === 'completed'
                        ? 'No completed tasks yet'
                        : filters.view === 'today'
                          ? "You're all clear for today"
                          : filters.view === 'inbox'
                            ? 'Your Inbox is empty'
                            : 'Your planner is clear'
                  }
                  subtitle={
                    searchOpen
                      ? 'Try another search term or clear your active filters.'
                      : filters.view === 'completed'
                        ? 'Tasks you check off will appear here so your active lists stay focused.'
                        : 'Enjoy the calm — or add your next priority whenever you are ready.'
                  }
                  onAddTask={
                    filters.view === 'completed'
                      ? undefined
                      : () => setInlineComposerOpen(true)
                  }
                />
              ) : (
                <>
                  {focusTasks.length > 0 && (
                    <section aria-label="Top 3 Focus" className="mb-6">
                      <div className="mb-1 flex items-center gap-1.5 border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                        <Star className="h-3.5 w-3.5 fill-[#F59E0B] text-[#F59E0B]" />
                        <h2 className="text-xs font-bold uppercase tracking-wider text-[#6B7280] dark:text-[#999999]">
                          Top 3 Focus
                        </h2>
                      </div>
                      {focusTasks.map((task) => (
                        <TaskRow
                          key={`focus-${task.id}`}
                          task={task}
                          todayStr={todayStr}
                          reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                          onToggleDone={handleToggleDone}
                          onToggleFocus={handleToggleFocus}
                          onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                          onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                          onGoToProject={handleGoToProject}
                          onQuickUpdate={handleQuickUpdateTask}
                          onDuplicate={handleDuplicate}
                          onCopyTask={handleCopyTask}
                          onDelete={handleDeleteTask}
                          onViewPhoto={(t) => setLightboxTask(t)}
                        />
                      ))}
                    </section>
                  )}

                  {filters.view === 'inbox' && inboxSections && !searchOpen ? (
                    <div className="space-y-6" data-testid="inbox-grouped-sections">
                      {inboxSections.overdue.length > 0 && (
                        <section aria-label="Overdue tasks" data-testid="inbox-section-overdue">
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#EA5332]">Overdue</h2>
                            <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                              {inboxSections.overdue.length}
                            </span>
                          </div>
                          {inboxSections.overdue.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              todayStr={todayStr}
                              reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                              onToggleDone={handleToggleDone}
                              onToggleFocus={handleToggleFocus}
                              onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                              onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                              onGoToProject={handleGoToProject}
                              onQuickUpdate={handleQuickUpdateTask}
                              onDuplicate={handleDuplicate}
                              onCopyTask={handleCopyTask}
                              onDelete={handleDeleteTask}
                              onViewPhoto={(t) => setLightboxTask(t)}
                            />
                          ))}
                        </section>
                      )}

                      {inboxSections.today.length > 0 && (
                        <section aria-label="Today tasks" data-testid="inbox-section-today">
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#16A34A]">Today</h2>
                            <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                              {inboxSections.today.length}
                            </span>
                          </div>
                          {inboxSections.today.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              todayStr={todayStr}
                              reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                              onToggleDone={handleToggleDone}
                              onToggleFocus={handleToggleFocus}
                              onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                              onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                              onGoToProject={handleGoToProject}
                              onQuickUpdate={handleQuickUpdateTask}
                              onDuplicate={handleDuplicate}
                              onCopyTask={handleCopyTask}
                              onDelete={handleDeleteTask}
                              onViewPhoto={(t) => setLightboxTask(t)}
                            />
                          ))}
                        </section>
                      )}

                      {inboxSections.upcoming.length > 0 && (
                        <section aria-label="Upcoming tasks" data-testid="inbox-section-upcoming">
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#6366F1] dark:text-[#818CF8]">
                              Upcoming
                            </h2>
                            <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                              {inboxSections.upcoming.length}
                            </span>
                          </div>
                          {inboxSections.upcoming.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              todayStr={todayStr}
                              reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                              onToggleDone={handleToggleDone}
                              onToggleFocus={handleToggleFocus}
                              onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                              onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                              onGoToProject={handleGoToProject}
                              onQuickUpdate={handleQuickUpdateTask}
                              onDuplicate={handleDuplicate}
                              onCopyTask={handleCopyTask}
                              onDelete={handleDeleteTask}
                              onViewPhoto={(t) => setLightboxTask(t)}
                            />
                          ))}
                        </section>
                      )}

                      {inboxSections.unsorted.length > 0 && (
                        <section aria-label="Unsorted tasks" data-testid="inbox-section-unsorted">
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                              Unsorted
                            </h2>
                            <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                              {inboxSections.unsorted.length}
                            </span>
                          </div>
                          {inboxSections.unsorted.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              todayStr={todayStr}
                              reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                              onToggleDone={handleToggleDone}
                              onToggleFocus={handleToggleFocus}
                              onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                              onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                              onGoToProject={handleGoToProject}
                              onQuickUpdate={handleQuickUpdateTask}
                              onDuplicate={handleDuplicate}
                              onCopyTask={handleCopyTask}
                              onDelete={handleDeleteTask}
                              onViewPhoto={(t) => setLightboxTask(t)}
                            />
                          ))}
                        </section>
                      )}

                      {inboxSections.completed.length > 0 && (
                        <section aria-label="Completed tasks" data-testid="inbox-section-completed">
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#6B7280] dark:text-[#999999]">
                              Completed
                            </h2>
                            <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                              {inboxSections.completed.length}
                            </span>
                          </div>
                          {inboxSections.completed.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              todayStr={todayStr}
                              reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                              onToggleDone={handleToggleDone}
                              onToggleFocus={handleToggleFocus}
                              onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                              onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                              onGoToProject={handleGoToProject}
                              onQuickUpdate={handleQuickUpdateTask}
                              onDuplicate={handleDuplicate}
                              onCopyTask={handleCopyTask}
                              onDelete={handleDeleteTask}
                              onViewPhoto={(t) => setLightboxTask(t)}
                            />
                          ))}
                        </section>
                      )}
                    </div>
                  ) : filters.view === 'today' && !searchOpen ? (
                    <>
                      {overdueTasks.length > 0 && (
                        <section aria-label="Overdue tasks" className="mb-6">
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#EA5332]">Overdue</h2>
                            <span
                              data-testid="today-overdue-count"
                              className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]"
                            >
                              {overdueTasks.length}
                            </span>
                          </div>
                          {overdueTasks.map((task) => (
                            <TaskRow
                              key={task.id}
                              task={task}
                              todayStr={todayStr}
                              showPinnedBadge
                              reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                              onToggleDone={handleToggleDone}
                              onToggleFocus={handleToggleFocus}
                              onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                              onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                              onGoToProject={handleGoToProject}
                              onQuickUpdate={handleQuickUpdateTask}
                              onDuplicate={handleDuplicate}
                              onCopyTask={handleCopyTask}
                              onDelete={handleDeleteTask}
                              onViewPhoto={(t) => setLightboxTask(t)}
                            />
                          ))}
                        </section>
                      )}

                      <section aria-label="Today tasks">
                        {overdueTasks.length > 0 && (
                          <div className="mb-1 flex items-center justify-between border-b border-[#EFECE6] pb-1.5 dark:border-[#2C2C2C]">
                            <h2 className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                              Today
                            </h2>
                            <span className="text-xs font-medium text-[#6B7280] tabular-nums dark:text-[#999999]">
                              {todaySectionTasks.length}
                            </span>
                          </div>
                        )}
                        {todaySectionTasks.map((task) => (
                          <TaskRow
                            key={task.id}
                            task={task}
                            todayStr={todayStr}
                            showPinnedBadge
                            reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                            onToggleDone={handleToggleDone}
                            onToggleFocus={handleToggleFocus}
                            onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                            onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                            onGoToProject={handleGoToProject}
                            onQuickUpdate={handleQuickUpdateTask}
                            onDuplicate={handleDuplicate}
                            onCopyTask={handleCopyTask}
                            onDelete={handleDeleteTask}
                            onViewPhoto={(t) => setLightboxTask(t)}
                          />
                        ))}
                      </section>
                    </>
                  ) : (
                    todaySectionTasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        todayStr={todayStr}
                        showPinnedBadge={false}
                        reminderDue={Boolean(activeReminderKeySet.has(buildReminderKey(task)))}
                        onToggleDone={handleToggleDone}
                        onToggleFocus={handleToggleFocus}
                        onOpenDetail={(t) => handleOpenTaskDetail(t, 'title')}
                        onOpenComment={(t) => handleOpenTaskDetail(t, 'notes')}
                        onGoToProject={handleGoToProject}
                        onQuickUpdate={handleQuickUpdateTask}
                        onDuplicate={handleDuplicate}
                        onCopyTask={handleCopyTask}
                        onDelete={handleDeleteTask}
                        onViewPhoto={(t) => setLightboxTask(t)}
                      />
                    ))
                  )}
                </>
              )}

              {/* Inline Quick Add Composer (hidden in Completed view) */}
              {filters.view !== 'completed' && (
                <div className="mt-3">
                  {inlineComposerOpen ? (
                    <QuickAddComposer
                      defaultDate={filters.view === 'today' ? todayStr : null}
                      defaultCategory={filters.category === 'All' ? 'Inbox' : filters.category}
                      smartDateParsing={settings.preferences.smartDateParsing}
                      autoReminderAtTime={settings.preferences.autoReminders === 'at_time'}
                      onSave={handleQuickAddSave}
                      onCancel={() => setInlineComposerOpen(false)}
                    />
                  ) : (
                    visibleTasks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setInlineComposerOpen(true)}
                        data-testid="inline-add-task-button"
                        className="group flex min-h-[38px] items-center gap-2 px-1 py-1.5 text-sm text-[#6B7280] hover:text-[var(--dwp-accent)] dark:text-[#999999] dark:hover:text-[var(--dwp-accent)]"
                      >
                        <Plus className="h-4 w-4 text-[var(--dwp-accent)]" />
                        <span>Add task</span>
                      </button>
                    )
                  )}
                </div>
              )}

              {/* Pagination for All Tasks / Projects / Completed (20 at a time) */}
              {(filters.view === 'all' || filters.view === 'completed' || searchOpen) &&
                allPageMeta.hasMore && (
                  <div className="mt-5 flex justify-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() =>
                        void loadTasksForView(searchOpen ? 'all' : filters.view, {
                          page: allPageMeta.page + 1,
                          append: true,
                        })
                      }
                      className="min-h-[38px] rounded-lg border border-[#E6E1DA] bg-white px-4 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] disabled:opacity-60 dark:border-[#343434] dark:bg-[#242424] dark:text-white"
                    >
                      {loadingMore
                        ? 'Loading more...'
                        : `Load more (${tasks.length} of ${allPageMeta.totalCount})`}
                    </button>
                  </div>
                )}
            </div>
          )}
        </main>
      </div>

      {/* Modals */}
      <TaskFormModal
        open={modalOpen}
        editingTask={editingTask}
        initialDueDate={modalInitialDueDate}
        initialCategory={filters.category === 'All' ? 'Inbox' : filters.category}
        initialFocusSection={modalFocusSection}
        onClose={() => {
          setModalOpen(false);
          setEditingTask(null);
          setModalInitialDueDate(null);
          setModalFocusSection('title');
        }}
        onSave={handleModalSave}
        onDeleteTask={handleDeleteTask}
        onViewPhoto={(t) => setLightboxTask(t)}
      />

      <PhotoLightboxModal
        task={lightboxTask}
        onClose={() => setLightboxTask(null)}
        onDeletePhoto={handleDeletePhoto}
      />

      <SettingsModal
        open={settingsOpen}
        user={user}
        settings={settings}
        todayProgress={todayProgress}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        onSaveSettings={handleSaveSettings}
        onDownloadBackup={handleDownloadBackup}
        onOpenCalendar={() => handleSelectView('calendar', 'All')}
        onCalendarSynced={() => {
          void loadTasksForView(filtersRef.current.view, { silent: false });
        }}
        onSignOut={handleSignOut}
      />

      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      {/* Undo Complete Toast */}
      {undoToast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="undo-complete-toast"
          className="fixed bottom-5 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-[#343434] bg-[#1F1F1F] px-4 py-2.5 text-xs font-medium text-white shadow-xl dark:border-[#3A3A3A] dark:bg-[#282828]"
        >
          <span className="truncate">{undoToast.message}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="undo-complete-button"
              onClick={() => void handleUndoComplete(undoToast)}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-white/15 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-[#FDBA74] transition-colors hover:bg-white/25"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                clearUndoTimer();
                setUndoToast(null);
              }}
              aria-label="Dismiss completed toast"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#9CA3AF] hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
