import type { Category, DisplayLayout, PlannerView, SortBy } from '../types/task.ts';

export const SAVE_ERROR_MESSAGE = 'Could not save — check internet and try again';

export type ThemeMode = 'light' | 'dark' | 'system';

export type ThemePalette =
  | 'daily'
  | 'moonstone'
  | 'tangerine'
  | 'kale'
  | 'blueberry'
  | 'lavender'
  | 'raspberry';

export type NotificationRowKey =
  | 'comments'
  | 'assigned'
  | 'completed'
  | 'uncompleted'
  | 'archived'
  | 'inviteAccepted'
  | 'inviteDeclined'
  | 'collaboratorLeft'
  | 'collaboratorRemoved';

export interface NotificationChannelSetting {
  email: boolean;
  mobile: boolean;
}

export interface UserPreferences {
  autoReminders: 'at_time' | 'none';
  desktopNotifications: boolean;
  mobileNotifications: boolean;
  emailReminders: boolean;
  smartDateParsing: boolean;
  showCompletedInLists: boolean;
  sidebarCollapsed: boolean;
  showUpcomingCount: boolean;
  dailyGoal: number;
  viewLayouts: Record<string, DisplayLayout>;
  notificationMatrix: Record<NotificationRowKey, NotificationChannelSetting>;
  dailyDigestEmail: boolean;
  whatsNewEmail: boolean;
  tipsAndTricksEmail: boolean;
}

export interface UserSettings {
  themeMode: ThemeMode;
  themePalette: ThemePalette;
  darkMode: boolean;
  soundEnabled: boolean;
  sortBy: SortBy;
  preferences: UserPreferences;
  updatedAt?: string;
}

export const DEFAULT_NOTIFICATION_MATRIX: Record<
  NotificationRowKey,
  NotificationChannelSetting
> = {
  comments: { email: false, mobile: true },
  assigned: { email: false, mobile: true },
  completed: { email: false, mobile: false },
  uncompleted: { email: false, mobile: false },
  archived: { email: false, mobile: false },
  inviteAccepted: { email: true, mobile: true },
  inviteDeclined: { email: true, mobile: false },
  collaboratorLeft: { email: false, mobile: false },
  collaboratorRemoved: { email: false, mobile: false },
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  autoReminders: 'at_time',
  desktopNotifications: true,
  mobileNotifications: true,
  emailReminders: false,
  smartDateParsing: true,
  showCompletedInLists: false,
  sidebarCollapsed: false,
  showUpcomingCount: true,
  dailyGoal: 5,
  viewLayouts: {},
  notificationMatrix: { ...DEFAULT_NOTIFICATION_MATRIX },
  dailyDigestEmail: false,
  whatsNewEmail: true,
  tipsAndTricksEmail: false,
};

export const DEFAULT_USER_SETTINGS: UserSettings = {
  themeMode: 'light',
  themePalette: 'daily',
  darkMode: false,
  soundEnabled: true,
  sortBy: 'dueDate',
  preferences: { ...DEFAULT_USER_PREFERENCES },
};

const VALID_THEME_MODES = new Set<ThemeMode>(['light', 'dark', 'system']);
const VALID_PALETTES = new Set<ThemePalette>([
  'daily',
  'moonstone',
  'tangerine',
  'kale',
  'blueberry',
  'lavender',
  'raspberry',
]);

export function resolveEffectiveDarkMode(
  themeMode: ThemeMode,
  prefersDarkSystem = false
): boolean {
  if (themeMode === 'dark') return true;
  if (themeMode === 'light') return false;
  return prefersDarkSystem;
}

const VALID_DISPLAY_LAYOUTS = new Set<DisplayLayout>(['list', 'board', 'calendar']);

export function getViewLayoutKey(view: PlannerView, category: 'All' | Category): string {
  if (view === 'all' && category !== 'All') {
    return `project:${category}`;
  }
  return view;
}

export function resolveViewLayout(
  preferences: Pick<UserPreferences, 'viewLayouts'> | undefined,
  view: PlannerView,
  category: 'All' | Category
): DisplayLayout {
  if (view === 'board') return 'board';
  if (view === 'calendar') return 'calendar';
  if (view === 'completed') return 'list';
  const key = getViewLayoutKey(view, category);
  const stored = preferences?.viewLayouts?.[key];
  return stored && VALID_DISPLAY_LAYOUTS.has(stored) ? stored : 'list';
}

export function normalizeUserSettings(
  raw: Record<string, unknown> | null | undefined
): UserSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_USER_SETTINGS,
      preferences: {
        ...DEFAULT_USER_PREFERENCES,
        viewLayouts: {},
        notificationMatrix: { ...DEFAULT_NOTIFICATION_MATRIX },
      },
    };
  }

  const rawMode =
    typeof raw.themeMode === 'string'
      ? raw.themeMode
      : typeof raw.theme_mode === 'string'
        ? raw.theme_mode
        : undefined;
  const legacyDark =
    typeof raw.darkMode === 'boolean'
      ? raw.darkMode
      : typeof raw.dark_mode === 'boolean'
        ? raw.dark_mode
        : undefined;

  const themeMode: ThemeMode =
    rawMode && VALID_THEME_MODES.has(rawMode as ThemeMode)
      ? (rawMode as ThemeMode)
      : legacyDark === true
        ? 'dark'
        : 'light';

  const rawPalette =
    typeof raw.themePalette === 'string'
      ? raw.themePalette
      : typeof raw.theme_palette === 'string'
        ? raw.theme_palette
        : 'daily';
  const themePalette: ThemePalette = VALID_PALETTES.has(rawPalette as ThemePalette)
    ? (rawPalette as ThemePalette)
    : 'daily';

  const darkMode =
    typeof legacyDark === 'boolean' ? legacyDark : themeMode === 'dark';

  const soundEnabled =
    typeof raw.soundEnabled === 'boolean'
      ? raw.soundEnabled
      : typeof raw.sound_enabled === 'boolean'
        ? raw.sound_enabled
        : DEFAULT_USER_SETTINGS.soundEnabled;

  const rawSort =
    typeof raw.sortBy === 'string'
      ? raw.sortBy
      : typeof raw.sort_by === 'string'
        ? raw.sort_by
        : 'dueDate';
  const sortBy: SortBy = rawSort === 'priority' ? 'priority' : 'dueDate';

  const rawPrefs =
    raw.preferences && typeof raw.preferences === 'object'
      ? (raw.preferences as Record<string, unknown>)
      : {};

  const rawMatrix =
    rawPrefs.notificationMatrix && typeof rawPrefs.notificationMatrix === 'object'
      ? (rawPrefs.notificationMatrix as Record<string, unknown>)
      : {};

  const notificationMatrix = { ...DEFAULT_NOTIFICATION_MATRIX };
  for (const key of Object.keys(DEFAULT_NOTIFICATION_MATRIX) as NotificationRowKey[]) {
    const entry = rawMatrix[key];
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      notificationMatrix[key] = {
        email:
          typeof rec.email === 'boolean'
            ? rec.email
            : DEFAULT_NOTIFICATION_MATRIX[key].email,
        mobile:
          typeof rec.mobile === 'boolean'
            ? rec.mobile
            : DEFAULT_NOTIFICATION_MATRIX[key].mobile,
      };
    }
  }

  const preferences: UserPreferences = {
    autoReminders: rawPrefs.autoReminders === 'none' ? 'none' : 'at_time',
    desktopNotifications:
      typeof rawPrefs.desktopNotifications === 'boolean'
        ? rawPrefs.desktopNotifications
        : DEFAULT_USER_PREFERENCES.desktopNotifications,
    mobileNotifications:
      typeof rawPrefs.mobileNotifications === 'boolean'
        ? rawPrefs.mobileNotifications
        : DEFAULT_USER_PREFERENCES.mobileNotifications,
    emailReminders:
      typeof rawPrefs.emailReminders === 'boolean'
        ? rawPrefs.emailReminders
        : DEFAULT_USER_PREFERENCES.emailReminders,
    smartDateParsing:
      typeof rawPrefs.smartDateParsing === 'boolean'
        ? rawPrefs.smartDateParsing
        : DEFAULT_USER_PREFERENCES.smartDateParsing,
    showCompletedInLists:
      typeof rawPrefs.showCompletedInLists === 'boolean'
        ? rawPrefs.showCompletedInLists
        : DEFAULT_USER_PREFERENCES.showCompletedInLists,
    sidebarCollapsed:
      typeof rawPrefs.sidebarCollapsed === 'boolean'
        ? rawPrefs.sidebarCollapsed
        : DEFAULT_USER_PREFERENCES.sidebarCollapsed,
    showUpcomingCount:
      typeof rawPrefs.showUpcomingCount === 'boolean'
        ? rawPrefs.showUpcomingCount
        : DEFAULT_USER_PREFERENCES.showUpcomingCount,
    dailyGoal:
      typeof rawPrefs.dailyGoal === 'number' &&
      Number.isFinite(rawPrefs.dailyGoal) &&
      rawPrefs.dailyGoal >= 1 &&
      rawPrefs.dailyGoal <= 50
        ? Math.round(rawPrefs.dailyGoal)
        : DEFAULT_USER_PREFERENCES.dailyGoal,
    viewLayouts: (() => {
      const normalized: Record<string, DisplayLayout> = {};
      const rawLayouts = rawPrefs.viewLayouts;
      if (rawLayouts && typeof rawLayouts === 'object' && !Array.isArray(rawLayouts)) {
        for (const [key, val] of Object.entries(rawLayouts as Record<string, unknown>)) {
          if (
            typeof key === 'string' &&
            key.length > 0 &&
            key.length <= 64 &&
            typeof val === 'string' &&
            VALID_DISPLAY_LAYOUTS.has(val as DisplayLayout)
          ) {
            normalized[key] = val as DisplayLayout;
          }
        }
      }
      return normalized;
    })(),
    notificationMatrix,
    dailyDigestEmail:
      typeof rawPrefs.dailyDigestEmail === 'boolean'
        ? rawPrefs.dailyDigestEmail
        : DEFAULT_USER_PREFERENCES.dailyDigestEmail,
    whatsNewEmail:
      typeof rawPrefs.whatsNewEmail === 'boolean'
        ? rawPrefs.whatsNewEmail
        : DEFAULT_USER_PREFERENCES.whatsNewEmail,
    tipsAndTricksEmail:
      typeof rawPrefs.tipsAndTricksEmail === 'boolean'
        ? rawPrefs.tipsAndTricksEmail
        : DEFAULT_USER_PREFERENCES.tipsAndTricksEmail,
  };

  return {
    themeMode,
    themePalette,
    darkMode,
    soundEnabled,
    sortBy,
    preferences,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

export function formatDatabaseWriteError(error: unknown): string {
  if (error instanceof Error) {
    const msg = error.message;
    if (
      msg === 'Task title is required.' ||
      msg === 'Task title cannot be empty.' ||
      msg === 'Invalid task identifier.' ||
      msg === 'Task not found.' ||
      msg === 'Photo attachment could not be verified.'
    ) {
      return msg;
    }
  }
  return SAVE_ERROR_MESSAGE;
}
