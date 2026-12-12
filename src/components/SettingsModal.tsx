import {
  Activity,
  AlertCircle,
  Archive,
  Bell,
  BellRing,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  ExternalLink,
  Palette,
  PanelLeft,
  Plug,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Unlink,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarSyncError,
  DEFAULT_GOOGLE_CALENDAR_TESTING_NOTE,
  disconnectGoogleCalendar,
  fetchGoogleCalendarStatus,
  getGoogleCalendarConnectUrl,
  syncGoogleCalendarNow,
  type GoogleCalendarStatus,
} from '../api/calendarApi';
import type { AuthUser } from '../types/auth';
import type { SortBy } from '../types/task';
import { playAlarmCycle, unlockReminderAudio } from '../utils/sound';
import type {
  NotificationRowKey,
  ThemeMode,
  ThemePalette,
  UserSettings,
} from '../utils/syncErrors';

export type SettingsTab =
  | 'account'
  | 'general'
  | 'subscription'
  | 'theme'
  | 'sidebar'
  | 'quickAdd'
  | 'productivity'
  | 'reminders'
  | 'notifications'
  | 'backups'
  | 'integrations'
  | 'calendars';

interface SettingsModalProps {
  open: boolean;
  user: AuthUser;
  settings: UserSettings;
  todayProgress?: { doneCount: number; totalCount: number; percent: number };
  initialTab?: SettingsTab;
  onClose: () => void;
  onSaveSettings: (next: UserSettings) => Promise<void>;
  onDownloadBackup: () => Promise<void>;
  onOpenCalendar: () => void;
  onCalendarSynced?: () => void;
  onSignOut: () => void;
}

const MENU_ITEMS: Array<{ id: SettingsTab; label: string; icon: typeof UserIcon }> = [
  { id: 'account', label: 'Account', icon: UserIcon },
  { id: 'general', label: 'General', icon: Settings2 },
  { id: 'subscription', label: 'Subscription', icon: CreditCard },
  { id: 'theme', label: 'Theme', icon: Palette },
  { id: 'sidebar', label: 'Sidebar', icon: PanelLeft },
  { id: 'quickAdd', label: 'Quick Add', icon: Sparkles },
  { id: 'productivity', label: 'Productivity', icon: Activity },
  { id: 'reminders', label: 'Reminders', icon: Bell },
  { id: 'notifications', label: 'Notifications', icon: BellRing },
  { id: 'backups', label: 'Backups', icon: Archive },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'calendars', label: 'Calendars', icon: Calendar },
];

const THEME_PALETTES: Array<{ id: ThemePalette; name: string; swatch: string; wash: string }> = [
  { id: 'daily', name: 'Daily Red', swatch: '#EA5332', wash: '#FDECE6' },
  { id: 'moonstone', name: 'Moonstone', swatch: '#5D6D7E', wash: '#EBF0F5' },
  { id: 'tangerine', name: 'Tangerine', swatch: '#EA7A1E', wash: '#FEF1E4' },
  { id: 'kale', name: 'Kale', swatch: '#2E7D5B', wash: '#E6F4ED' },
  { id: 'blueberry', name: 'Blueberry', swatch: '#2563EB', wash: '#EBF2FE' },
  { id: 'lavender', name: 'Lavender', swatch: '#7C3AED', wash: '#F2ECFE' },
  { id: 'raspberry', name: 'Raspberry', swatch: '#DB2777', wash: '#FCEBF3' },
];

const NOTIFICATION_ROWS: Array<{ key: NotificationRowKey; label: string }> = [
  { key: 'comments', label: 'Comments' },
  { key: 'assigned', label: 'Task assigned' },
  { key: 'completed', label: 'Task completed' },
  { key: 'uncompleted', label: 'Task uncompleted' },
  { key: 'archived', label: 'Project archived' },
  { key: 'inviteAccepted', label: 'Invitation accepted' },
  { key: 'inviteDeclined', label: 'Invitation declined' },
  { key: 'collaboratorLeft', label: 'Collaborator left' },
  { key: 'collaboratorRemoved', label: 'Collaborator removed' },
];

export function SettingsModal({
  open,
  user,
  settings,
  todayProgress = { doneCount: 0, totalCount: 0, percent: 0 },
  initialTab = 'theme',
  onClose,
  onSaveSettings,
  onDownloadBackup,
  onOpenCalendar,
  onCalendarSynced,
  onSignOut,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<UserSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [testReminderChip, setTestReminderChip] = useState<string | null>(null);
  const [helpExpanded, setHelpExpanded] = useState(false);

  const [calendarStatus, setCalendarStatus] = useState<GoogleCalendarStatus | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarConnecting, setCalendarConnecting] = useState(false);
  const [calendarSyncing, setCalendarSyncing] = useState(false);
  const [calendarDisconnecting, setCalendarDisconnecting] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [calendarNotice, setCalendarNotice] = useState<string | null>(null);
  const [blockedAuthUrl, setBlockedAuthUrl] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const oauthCleanupRef = useRef<(() => void) | null>(null);

  const loadCalendarStatus = useCallback(async () => {
    setCalendarLoading(true);
    try {
      const status = await fetchGoogleCalendarStatus();
      setCalendarStatus(status);
      setCalendarError(null);
    } catch (err) {
      setCalendarError(
        err instanceof Error ? err.message : 'Could not load Google Calendar status.'
      );
    } finally {
      setCalendarLoading(false);
    }
  }, []);

  useEffect(() => {
    // Only reset draft & tab when modal transitions from closed -> open,
    // so 3-second background sync ticks never reset activeTab or wipe unsaved choices.
    if (open && !wasOpenRef.current) {
      setDraft(settings);
      setActiveTab(initialTab);
      setStatusMessage(null);
      setErrorMessage(null);
      setTestReminderChip(null);
      setHelpExpanded(false);
      setCalendarError(null);
      setCalendarNotice(null);
      setBlockedAuthUrl(null);
      void loadCalendarStatus();
    }
    if (!open && wasOpenRef.current) {
      oauthCleanupRef.current?.();
      oauthCleanupRef.current = null;
      setCalendarConnecting(false);
    }
    wasOpenRef.current = open;
  }, [open, settings, initialTab, loadCalendarStatus]);

  useEffect(() => {
    return () => {
      oauthCleanupRef.current?.();
      oauthCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleConnectGoogleCalendar = async () => {
    oauthCleanupRef.current?.();
    oauthCleanupRef.current = null;
    setCalendarConnecting(true);
    setCalendarError(null);
    setCalendarNotice(null);
    setBlockedAuthUrl(null);

    try {
      const { url } = await getGoogleCalendarConnectUrl();
      const popup = window.open(
        url,
        'google_calendar_oauth',
        'width=540,height=680,resizable=yes,scrollbars=yes'
      );

      if (!popup || popup.closed) {
        setBlockedAuthUrl(url);
        setCalendarConnecting(false);
        const onWindowFocus = () => {
          void loadCalendarStatus();
        };
        window.addEventListener('focus', onWindowFocus, { once: true });
        oauthCleanupRef.current = () => {
          window.removeEventListener('focus', onWindowFocus);
        };
        return;
      }

      let settled = false;
      const cleanup = () => {
        window.removeEventListener('message', onMessage);
        window.clearInterval(pollTimer);
        window.clearTimeout(timeoutTimer);
        oauthCleanupRef.current = null;
      };

      const onMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        if (event.source && event.source !== popup) return;
        const data = event.data as
          | { type?: string; provider?: string; error?: string }
          | undefined;
        if (!data || data.provider !== 'google_calendar') return;

        if (data.type === 'OAUTH_AUTH_SUCCESS') {
          settled = true;
          cleanup();
          setCalendarConnecting(false);
          setCalendarError(null);
          setCalendarNotice('Google Calendar connected. Click Sync now to run your first sync.');
          void loadCalendarStatus();
          onCalendarSynced?.();
        } else if (data.type === 'OAUTH_AUTH_ERROR') {
          settled = true;
          cleanup();
          setCalendarConnecting(false);
          setCalendarError(data.error || 'Google Calendar authorization failed.');
          void loadCalendarStatus();
        }
      };

      const pollTimer = window.setInterval(() => {
        if (popup.closed && !settled) {
          settled = true;
          cleanup();
          setCalendarConnecting(false);
          void loadCalendarStatus();
        }
      }, 400);

      const timeoutTimer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          setCalendarConnecting(false);
        }
      }, 5 * 60 * 1000);

      window.addEventListener('message', onMessage);
      oauthCleanupRef.current = cleanup;
    } catch (err) {
      setCalendarConnecting(false);
      setCalendarError(
        err instanceof Error ? err.message : 'Could not start Google Calendar connection.'
      );
    }
  };

  const handleSyncGoogleCalendar = async () => {
    setCalendarSyncing(true);
    setCalendarError(null);
    setCalendarNotice(null);
    try {
      const result = await syncGoogleCalendarNow();
      setCalendarStatus(result.status);
      const parts = [
        `${result.imported} imported`,
        `${result.exported} exported`,
        `${result.updated} updated`,
      ];
      if (result.removed > 0) {
        parts.push(`${result.removed} unlinked`);
      }
      setCalendarNotice(`Synced primary calendar — ${parts.join(', ')}.`);
      onCalendarSynced?.();
    } catch (err) {
      if (err instanceof CalendarSyncError && err.status) {
        setCalendarStatus(err.status);
      }
      setCalendarError(
        err instanceof Error ? err.message : 'Google Calendar sync failed.'
      );
    } finally {
      setCalendarSyncing(false);
    }
  };

  const handleDisconnectGoogleCalendar = async () => {
    setCalendarDisconnecting(true);
    setCalendarError(null);
    setCalendarNotice(null);
    try {
      const nextStatus = await disconnectGoogleCalendar();
      setCalendarStatus(nextStatus);
      setCalendarNotice('Google Calendar disconnected. Your local tasks were kept intact.');
      onCalendarSynced?.();
    } catch (err) {
      setCalendarError(
        err instanceof Error ? err.message : 'Could not disconnect Google Calendar.'
      );
    } finally {
      setCalendarDisconnecting(false);
    }
  };

  const formatLastSynced = (iso: string | null) => {
    if (!iso) return 'Not synced yet';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return 'Not synced yet';
    return parsed.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  };

  const commitPatch = async (next: UserSettings, closeOnDone = false) => {
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onSaveSettings(next);
      setStatusMessage('Settings saved to your account.');
      if (closeOnDone) {
        onClose();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not save — check internet and try again'
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleMatrixCell = (rowKey: NotificationRowKey, channel: 'email' | 'mobile') => {
    const next: UserSettings = {
      ...draft,
      preferences: {
        ...draft.preferences,
        notificationMatrix: {
          ...draft.preferences.notificationMatrix,
          [rowKey]: {
            ...draft.preferences.notificationMatrix[rowKey],
            [channel]: !draft.preferences.notificationMatrix[rowKey][channel],
          },
        },
      },
    };
    setDraft(next);
    void commitPatch(next);
  };

  const initials = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-0 sm:p-4"
    >
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-white dark:bg-[#202020] sm:h-[86vh] sm:max-h-[720px] sm:max-w-4xl sm:flex-row sm:rounded-2xl sm:border sm:border-[#E6E1DA] sm:shadow-2xl dark:sm:border-[#343434]">
        {/* Left Navigation Menu */}
        <aside className="shrink-0 border-b border-[#EFECE6] bg-[#FBF6F0] p-3 dark:border-[#2C2C2C] dark:bg-[#181818] sm:w-56 sm:overflow-y-auto sm:border-b-0 sm:border-r sm:p-4">
          <div className="mb-2 flex items-center justify-between px-2">
            <h2 className="text-sm font-bold text-[#1F1F1F] dark:text-white">Settings</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#EFE9E0] sm:hidden dark:text-[#999999]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex gap-1 overflow-x-auto sm:flex-col sm:gap-0.5">
            {MENU_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`settings-nav-${item.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => {
                    setActiveTab(item.id);
                    setStatusMessage(null);
                    setErrorMessage(null);
                  }}
                  className={`flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors sm:w-full ${
                    isActive
                      ? 'bg-[var(--dwp-accent-wash)] font-semibold text-[var(--dwp-accent)]'
                      : 'text-[#4B5563] hover:bg-[#EFE9E0]/70 dark:text-[#CCCCCC] dark:hover:bg-[#262626]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Content Area */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-white dark:bg-[#202020]">
          <div className="hidden shrink-0 items-center justify-between border-b border-[#EFECE6] px-6 py-3.5 dark:border-[#2C2C2C] sm:flex">
            <h3
              data-testid="settings-panel-heading"
              className="text-base font-bold text-[#1F1F1F] dark:text-white"
            >
              {MENU_ITEMS.find((m) => m.id === activeTab)?.label}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6B7280] hover:bg-[#FBF6F0] dark:text-[#999999] dark:hover:bg-[#2E2E2E]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            data-testid="settings-scroll-body"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:p-6"
          >
            {errorMessage && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-[#EA5332]/40 bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#B91C1C]"
              >
                {errorMessage}
              </div>
            )}
            {statusMessage && (
              <div
                role="status"
                className="mb-4 rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-4 py-2.5 text-xs font-semibold text-[#15803D]"
              >
                {statusMessage}
              </div>
            )}

            {activeTab === 'account' && (
              <div className="space-y-5" data-testid="settings-panel-account">
                <div className="flex items-center gap-4 rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-4 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--dwp-accent)] text-lg font-bold text-white">
                    {initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-[#1F1F1F] dark:text-white">
                      {user.displayName || 'Planner User'}
                    </p>
                    <p className="truncate text-xs text-[#6B7280] dark:text-[#999999]">
                      {user.email}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-4 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <p className="text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                    Account ID (Netlify Database)
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-[#1F1F1F] dark:text-[#E5E5E5]">
                    {user.id}
                  </p>
                  <p className="mt-3 text-xs text-[#6B7280] dark:text-[#999999]">
                    Authenticated via Firebase Authentication. All tasks, subtasks, reminders, and
                    settings are synced strictly under your account ID.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="rounded-lg border border-[#EA5332]/40 bg-[#FEF2F2] px-4 py-2 text-xs font-semibold text-[#EA5332] hover:bg-[#FEE2E2]"
                >
                  Sign out
                </button>
              </div>
            )}

            {activeTab === 'general' && (
              <div className="space-y-4" data-testid="settings-panel-general">
                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-3.5 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Reminder sound
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Play gentle tri-tone chime once when a reminder is due while app is open
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Reminder sound"
                    checked={draft.soundEnabled}
                    onChange={(e) => {
                      const next = { ...draft, soundEnabled: e.target.checked };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="h-4 w-4 accent-[var(--dwp-accent)]"
                  />
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-3.5 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Default list sort
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Synced across your devices
                    </p>
                  </div>
                  <select
                    aria-label="Default list sort"
                    value={draft.sortBy}
                    onChange={(e) => {
                      const next = { ...draft, sortBy: e.target.value as SortBy };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="min-h-[36px] rounded-lg border border-[#E6E1DA] bg-white px-2.5 text-xs font-medium dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
                  >
                    <option value="dueDate">Due date</option>
                    <option value="priority">Priority</option>
                  </select>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-3.5 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Show completed tasks in lists
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Keep completed tasks visible beneath active items in Today &amp; Inbox
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Show completed tasks in lists"
                    checked={draft.preferences.showCompletedInLists}
                    onChange={(e) => {
                      const next: UserSettings = {
                        ...draft,
                        preferences: {
                          ...draft.preferences,
                          showCompletedInLists: e.target.checked,
                        },
                      };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="h-4 w-4 accent-[var(--dwp-accent)]"
                  />
                </div>
              </div>
            )}

            {activeTab === 'subscription' && (
              <div className="space-y-4" data-testid="settings-panel-subscription">
                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-5 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-[var(--dwp-accent)]">
                        Active Plan
                      </p>
                      <h4 className="mt-0.5 text-lg font-bold text-[#1F1F1F] dark:text-white">
                        Daily Work Planner Workspace
                      </h4>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#F0FDF4] px-2.5 py-1 text-xs font-semibold text-[#15803D] dark:bg-[#172E1E] dark:text-[#86EFAC]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Active
                    </span>
                  </div>
                  <ul className="mt-4 space-y-2 text-xs text-[#4B5563] dark:text-[#CCCCCC]">
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                      <span>Unlimited tasks, subtasks, recurring schedules &amp; Top 3 Focus</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                      <span>Multi-device sync via Netlify Database every 3 seconds</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                      <span>Private camera &amp; photo attachments via Netlify Blobs</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                      <span>All 7 color themes, Light/Dark/System mode &amp; JSON export</span>
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {activeTab === 'theme' && (
              <div className="space-y-6" data-testid="settings-panel-theme">
                <div>
                  <p className="mb-2 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                    Appearance
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {(['light', 'dark', 'system'] as ThemeMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            themeMode: mode,
                            darkMode: mode === 'dark',
                          }))
                        }
                        className={`min-h-[42px] rounded-lg border px-3 text-xs font-semibold capitalize transition-colors ${
                          draft.themeMode === mode
                            ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent-wash)] text-[var(--dwp-accent)]'
                            : 'border-[#E6E1DA] bg-white text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                    Theme
                  </p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {THEME_PALETTES.map((palette) => {
                      const isSelected = draft.themePalette === palette.id;
                      return (
                        <button
                          key={palette.id}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, themePalette: palette.id }))
                          }
                          className={`flex items-center justify-between rounded-xl border p-3 text-left transition-colors ${
                            isSelected
                              ? 'border-[var(--dwp-accent)] bg-[var(--dwp-accent-wash)]'
                              : 'border-[#E6E1DA] bg-white hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:hover:bg-[#282828]'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className="flex h-7 w-7 items-center justify-center rounded-full"
                              style={{ backgroundColor: palette.swatch }}
                            >
                              {isSelected && <Check className="h-3.5 w-3.5 text-white" />}
                            </span>
                            <div>
                              <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                                {palette.name}
                              </p>
                              <div className="mt-1 flex items-center gap-1">
                                <span
                                  className="h-1.5 w-8 rounded-full"
                                  style={{ backgroundColor: palette.swatch }}
                                />
                                <span
                                  className="h-1.5 w-5 rounded-full"
                                  style={{ backgroundColor: palette.wash }}
                                />
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2 border-t border-[#EFECE6] pt-4 dark:border-[#2C2C2C]">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(settings);
                      onClose();
                    }}
                    className="min-h-[38px] rounded-lg border border-[#E6E1DA] px-4 text-xs font-semibold text-[#4B5563] hover:bg-[#FBF6F0] dark:border-[#343434] dark:text-[#CCCCCC]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void commitPatch(draft, true)}
                    className="min-h-[38px] rounded-lg bg-[var(--dwp-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)] disabled:opacity-60"
                  >
                    {saving ? 'Updating...' : 'Update'}
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'sidebar' && (
              <div className="space-y-4" data-testid="settings-panel-sidebar">
                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-3.5 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Show Upcoming count badge
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Display scheduled upcoming count next to Upcoming
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Show Upcoming count badge"
                    checked={draft.preferences.showUpcomingCount}
                    onChange={(e) => {
                      const next: UserSettings = {
                        ...draft,
                        preferences: {
                          ...draft.preferences,
                          showUpcomingCount: e.target.checked,
                        },
                      };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="h-4 w-4 accent-[var(--dwp-accent)]"
                  />
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-3.5 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Collapse sidebar on desktop
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Hide navigation rail for distraction-free focus
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Collapse sidebar on desktop"
                    checked={draft.preferences.sidebarCollapsed}
                    onChange={(e) => {
                      const next: UserSettings = {
                        ...draft,
                        preferences: {
                          ...draft.preferences,
                          sidebarCollapsed: e.target.checked,
                        },
                      };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="h-4 w-4 accent-[var(--dwp-accent)]"
                  />
                </div>
              </div>
            )}

            {activeTab === 'quickAdd' && (
              <div className="space-y-4" data-testid="settings-panel-quickAdd">
                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-3.5 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Smart date &amp; project recognition
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Automatically highlight dates, times, repeats, #projects, and p1–p4
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Smart date and project recognition"
                    checked={draft.preferences.smartDateParsing}
                    onChange={(e) => {
                      const next: UserSettings = {
                        ...draft,
                        preferences: {
                          ...draft.preferences,
                          smartDateParsing: e.target.checked,
                        },
                      };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="h-4 w-4 accent-[var(--dwp-accent)]"
                  />
                </div>

                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-4 text-xs dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <p className="font-semibold text-[#1F1F1F] dark:text-white">
                    Supported Quick Add syntax
                  </p>
                  <ul className="mt-2 space-y-1.5 text-[#6B7280] dark:text-[#999999]">
                    <li>
                      <code className="font-mono text-[#EA5332]">garri at 4pm</code> → Today 4:00 PM
                    </li>
                    <li>
                      <code className="font-mono text-[#EA5332]">Read book in 30 min</code> → 30 min from now
                    </li>
                    <li>
                      <code className="font-mono text-[#EA5332]">Call mum Friday 10am #Personal p1</code> → Friday · Personal · P1
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {activeTab === 'productivity' && (
              <div className="space-y-4" data-testid="settings-panel-productivity">
                <div className="rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <label
                    htmlFor="daily-goal-input"
                    className="block text-sm font-semibold text-[#1F1F1F] dark:text-white"
                  >
                    Daily goal (tasks per day)
                  </label>
                  <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#999999]">
                    Set your daily completion target synced across devices
                  </p>
                  <div className="mt-3 flex items-center gap-3">
                    <input
                      id="daily-goal-input"
                      type="number"
                      min={1}
                      max={50}
                      value={draft.preferences.dailyGoal}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(50, Number(e.target.value) || 5));
                        const next: UserSettings = {
                          ...draft,
                          preferences: { ...draft.preferences, dailyGoal: val },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="min-h-[38px] w-24 rounded-lg border border-[#E6E1DA] px-3 text-sm dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
                    />
                    <span className="text-xs text-[#6B7280] dark:text-[#999999]">
                      tasks completed per day
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-4 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#1F1F1F] dark:text-white">
                    <span>Today&apos;s completion progress</span>
                    <span className="tabular-nums">
                      {todayProgress.doneCount} / {draft.preferences.dailyGoal} goal (
                      {todayProgress.doneCount} of {todayProgress.totalCount} scheduled today)
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E6E1DA] dark:bg-[#2F2F2F]">
                    <div
                      className="h-full rounded-full bg-[#16A34A] transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (todayProgress.doneCount / Math.max(1, draft.preferences.dailyGoal)) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'reminders' && (
              <div className="space-y-4" data-testid="settings-panel-reminders">
                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-4 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <h4 className="text-sm font-bold text-[#1F1F1F] dark:text-white">
                    Give your memory a rest
                  </h4>
                  <p className="mt-1 text-xs text-[#6B7280] dark:text-[#999999]">
                    Receive one clean in-app reminder chip at the scheduled task time — no repeating
                    loop alarms or push permission prompts.
                  </p>
                </div>

                <div className="rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <label
                    htmlFor="auto-reminders-select"
                    className="block text-sm font-semibold text-[#1F1F1F] dark:text-white"
                  >
                    Automatic reminders
                  </label>
                  <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#999999]">
                    Automatically add an in-app reminder when you schedule a task with a time
                  </p>
                  <select
                    id="auto-reminders-select"
                    value={draft.preferences.autoReminders}
                    onChange={(e) => {
                      const next: UserSettings = {
                        ...draft,
                        preferences: {
                          ...draft.preferences,
                          autoReminders: e.target.value === 'none' ? 'none' : 'at_time',
                        },
                      };
                      setDraft(next);
                      void commitPatch(next);
                    }}
                    className="mt-2.5 min-h-[38px] w-full rounded-lg border border-[#E6E1DA] bg-white px-3 text-xs font-medium dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
                  >
                    <option value="at_time">At time of task</option>
                    <option value="none">None</option>
                  </select>
                </div>

                <div className="space-y-2 rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <div className="flex items-center justify-between py-1">
                    <span className="text-sm font-medium text-[#1F1F1F] dark:text-white">
                      Desktop notifications
                    </span>
                    <input
                      type="checkbox"
                      aria-label="Desktop notifications"
                      checked={draft.preferences.desktopNotifications}
                      onChange={(e) => {
                        const next: UserSettings = {
                          ...draft,
                          preferences: {
                            ...draft.preferences,
                            desktopNotifications: e.target.checked,
                          },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </div>

                  <div className="flex items-center justify-between border-t border-[#EFECE6] py-2 dark:border-[#2C2C2C]">
                    <span className="text-sm font-medium text-[#1F1F1F] dark:text-white">
                      Mobile notifications
                    </span>
                    <input
                      type="checkbox"
                      aria-label="Mobile notifications"
                      checked={draft.preferences.mobileNotifications}
                      onChange={(e) => {
                        const next: UserSettings = {
                          ...draft,
                          preferences: {
                            ...draft.preferences,
                            mobileNotifications: e.target.checked,
                          },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </div>

                  <div className="flex items-center justify-between border-t border-[#EFECE6] py-2 dark:border-[#2C2C2C]">
                    <span className="text-sm font-medium text-[#1F1F1F] dark:text-white">
                      Email reminders
                    </span>
                    <input
                      type="checkbox"
                      aria-label="Email reminders"
                      checked={draft.preferences.emailReminders}
                      onChange={(e) => {
                        const next: UserSettings = {
                          ...draft,
                          preferences: {
                            ...draft.preferences,
                            emailReminders: e.target.checked,
                          },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </div>

                  <div className="flex items-center justify-between border-t border-[#EFECE6] pt-2 dark:border-[#2C2C2C]">
                    <span className="text-sm font-medium text-[#1F1F1F] dark:text-white">
                      Reminder chime sound
                    </span>
                    <input
                      type="checkbox"
                      aria-label="Reminder chime sound"
                      checked={draft.soundEnabled}
                      onChange={(e) => {
                        const next = { ...draft, soundEnabled: e.target.checked };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </div>
                </div>

                {/* Live Reminder Preview Card + Test Buttons */}
                <div className="rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                      Reminder preview
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          unlockReminderAudio();
                          if (draft.soundEnabled) void playAlarmCycle();
                          setTestReminderChip('Web reminder preview triggered: Get groceries · Today 9:00 AM · now');
                        }}
                        className="rounded-lg border border-[#E6E1DA] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
                      >
                        Test web
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          unlockReminderAudio();
                          if (draft.soundEnabled) void playAlarmCycle();
                          setTestReminderChip('Mobile banner preview: Get groceries · Today 9:00 AM · now');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E6E1DA] bg-white px-3 py-1.5 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white"
                      >
                        <Smartphone className="h-3.5 w-3.5" />
                        <span>Test mobile</span>
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-[#EA5332]/35 bg-[#FDECE6] px-3.5 py-2.5 text-xs dark:bg-[#38211B]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Bell className="h-3.5 w-3.5 shrink-0 text-[#EA5332]" />
                      <span className="truncate font-semibold text-[#1F1F1F] dark:text-white">
                        Get groceries
                      </span>
                      <span className="shrink-0 text-[#6B7280] dark:text-[#CCCCCC]">
                        · Today 09:00 · now
                      </span>
                    </div>
                    <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1F1F1F] dark:bg-[#242424] dark:text-white">
                      {draft.preferences.autoReminders === 'none' ? 'Manual only' : 'Auto'}
                    </span>
                  </div>

                  {testReminderChip && (
                    <div
                      role="status"
                      className="mt-2.5 flex items-center justify-between rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-3 py-2 text-xs font-medium text-[#15803D]"
                    >
                      <span>{testReminderChip}</span>
                      <button
                        type="button"
                        onClick={() => setTestReminderChip(null)}
                        className="ml-2 text-xs font-semibold underline"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>

                {/* Expandable help section */}
                <div className="rounded-xl border border-[#EFECE6] dark:border-[#2C2C2C]">
                  <button
                    type="button"
                    onClick={() => setHelpExpanded((prev) => !prev)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-[#4B5563] hover:bg-[#FAF7F3] dark:text-[#CCCCCC] dark:hover:bg-[#191919]"
                  >
                    <span>Reminders not working?</span>
                    {helpExpanded ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                  </button>
                  {helpExpanded && (
                    <div className="border-t border-[#EFECE6] px-4 py-3 text-xs leading-relaxed text-[#6B7280] dark:border-[#2C2C2C] dark:text-[#999999]">
                      In-app reminders trigger once at the scheduled due time while Daily Work Planner
                      is open. Keep Reminder chime sound turned on in General/Reminders and make sure
                      your task includes a specific time (e.g., &quot;garri at 4pm&quot;).
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'notifications' && (
              <div className="space-y-5" data-testid="settings-panel-notifications">
                <div className="overflow-hidden rounded-xl border border-[#EFECE6] dark:border-[#2C2C2C]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF7F3] text-[#6B7280] dark:bg-[#191919] dark:text-[#999999]">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Notification type</th>
                        <th className="px-4 py-2.5 text-center font-semibold">Email</th>
                        <th className="px-4 py-2.5 text-center font-semibold">Mobile</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFECE6] dark:divide-[#2C2C2C]">
                      {NOTIFICATION_ROWS.map((row) => {
                        const cell = draft.preferences.notificationMatrix[row.key];
                        return (
                          <tr key={row.key}>
                            <td className="px-4 py-2.5 text-sm text-[#1F1F1F] dark:text-white">
                              {row.label}
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${row.label} email`}
                                checked={cell.email}
                                onChange={() => toggleMatrixCell(row.key, 'email')}
                                className="h-4 w-4 accent-[var(--dwp-accent)]"
                              />
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${row.label} mobile`}
                                checked={cell.mobile}
                                onChange={() => toggleMatrixCell(row.key, 'mobile')}
                                className="h-4 w-4 accent-[var(--dwp-accent)]"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-2 rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <p className="text-xs font-semibold text-[#6B7280] dark:text-[#999999]">
                    Email summaries
                  </p>
                  <label className="flex items-center justify-between py-1 text-sm text-[#1F1F1F] dark:text-white">
                    <span>Daily digest email</span>
                    <input
                      type="checkbox"
                      checked={draft.preferences.dailyDigestEmail}
                      onChange={(e) => {
                        const next: UserSettings = {
                          ...draft,
                          preferences: { ...draft.preferences, dailyDigestEmail: e.target.checked },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </label>
                  <label className="flex items-center justify-between py-1 text-sm text-[#1F1F1F] dark:text-white">
                    <span>What&apos;s new updates</span>
                    <input
                      type="checkbox"
                      checked={draft.preferences.whatsNewEmail}
                      onChange={(e) => {
                        const next: UserSettings = {
                          ...draft,
                          preferences: { ...draft.preferences, whatsNewEmail: e.target.checked },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </label>
                  <label className="flex items-center justify-between py-1 text-sm text-[#1F1F1F] dark:text-white">
                    <span>Tips &amp; tricks</span>
                    <input
                      type="checkbox"
                      checked={draft.preferences.tipsAndTricksEmail}
                      onChange={(e) => {
                        const next: UserSettings = {
                          ...draft,
                          preferences: {
                            ...draft.preferences,
                            tipsAndTricksEmail: e.target.checked,
                          },
                        };
                        setDraft(next);
                        void commitPatch(next);
                      }}
                      className="h-4 w-4 accent-[var(--dwp-accent)]"
                    />
                  </label>
                </div>
              </div>
            )}

            {activeTab === 'backups' && (
              <div className="space-y-4" data-testid="settings-panel-backups">
                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-5 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <h4 className="text-sm font-bold text-[#1F1F1F] dark:text-white">
                    Download JSON backup
                  </h4>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#6B7280] dark:text-[#999999]">
                    Your tasks, subtasks, reminders, recurring schedules, and settings are continuously
                    saved in Netlify Database. Download a full JSON snapshot for your records at any time.
                  </p>
                  <button
                    type="button"
                    disabled={backingUp}
                    data-testid="download-json-backup-button"
                    onClick={async () => {
                      setBackingUp(true);
                      setErrorMessage(null);
                      setStatusMessage(null);
                      try {
                        await onDownloadBackup();
                        setStatusMessage('Backup JSON downloaded.');
                      } catch (err) {
                        setErrorMessage(
                          err instanceof Error ? err.message : 'Could not export backup.'
                        );
                      } finally {
                        setBackingUp(false);
                      }
                    }}
                    className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[var(--dwp-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)] disabled:opacity-60"
                  >
                    <Download className="h-4 w-4" />
                    <span>{backingUp ? 'Preparing export...' : 'Download JSON backup'}</span>
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'integrations' && (
              <div className="space-y-3" data-testid="settings-panel-integrations">
                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Netlify Database
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Primary single source of truth for tasks, subtasks, reminders, and settings
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2 py-0.5 text-xs font-semibold text-[#15803D]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Connected
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Firebase Authentication
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Google Sign-In &amp; Email/Password identity verification
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2 py-0.5 text-xs font-semibold text-[#15803D]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Connected
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <div>
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Netlify Blobs
                    </p>
                    <p className="text-xs text-[#6B7280] dark:text-[#999999]">
                      Private task photo uploads &amp; thumbnails
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2 py-0.5 text-xs font-semibold text-[#15803D]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Active
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#EFECE6] p-4 dark:border-[#2C2C2C]">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1F1F1F] dark:text-white">
                      Google Calendar
                    </p>
                    <p className="truncate text-xs text-[#6B7280] dark:text-[#999999]">
                      {calendarStatus?.connected
                        ? `Connected as ${calendarStatus.connectedEmail || 'Primary calendar'}`
                        : 'Two-way primary calendar sync via server-side OAuth'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {calendarStatus?.connected ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2 py-0.5 text-xs font-semibold text-[#15803D] dark:bg-[#172E1E] dark:text-[#86EFAC]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Connected
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-[#FEF2F2] px-2 py-0.5 text-xs font-semibold text-[#B91C1C] dark:bg-[#3A1E1E] dark:text-[#FCA5A5]">
                        <AlertCircle className="h-3.5 w-3.5" />
                        Not connected
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('calendars')}
                      className="rounded-lg border border-[#E6E1DA] px-2.5 py-1 text-xs font-semibold text-[#1F1F1F] hover:bg-[#FBF6F0] dark:border-[#343434] dark:text-white dark:hover:bg-[#2A2A2A]"
                    >
                      Manage
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'calendars' && (
              <div className="space-y-4" data-testid="settings-panel-calendars">
                <div className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-5 dark:border-[#2C2C2C] dark:bg-[#191919]">
                  <h4 className="text-sm font-bold text-[#1F1F1F] dark:text-white">
                    Built-in Month Calendar &amp; Week Strip
                  </h4>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#6B7280] dark:text-[#999999]">
                    Browse tasks by month grid with status indicators (overdue red, completed green,
                    upcoming indigo) or use the Sun–Sat week strip inside Upcoming.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenCalendar();
                      onClose();
                    }}
                    className="mt-4 inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[var(--dwp-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)]"
                  >
                    <Calendar className="h-4 w-4" />
                    <span>Open Calendar view</span>
                  </button>
                </div>

                <div
                  data-testid="google-calendar-setup-card"
                  className="rounded-xl border border-[#EFECE6] p-5 dark:border-[#2C2C2C]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#1F1F1F] dark:text-white">
                        Google Calendar Sync
                      </h4>
                      <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#999999]">
                        Primary calendar · Imports land in Inbox · Auto-pushes dated task edits
                      </p>
                    </div>
                    {calendarStatus?.connected ? (
                      <span
                        data-testid="google-calendar-status"
                        className="inline-flex items-center gap-1 rounded bg-[#F0FDF4] px-2.5 py-1 text-xs font-semibold text-[#15803D] dark:bg-[#172E1E] dark:text-[#86EFAC]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Connected
                      </span>
                    ) : (
                      <span
                        data-testid="google-calendar-status"
                        className="inline-flex items-center gap-1 rounded bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C] dark:bg-[#3A1E1E] dark:text-[#FCA5A5]"
                      >
                        <AlertCircle className="h-3.5 w-3.5" />
                        Not connected
                      </span>
                    )}
                  </div>

                  {(calendarError || calendarStatus?.lastSyncError) && (
                    <div
                      role="alert"
                      data-testid="google-calendar-error"
                      className="mt-3 rounded-lg border border-[#EA5332]/40 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] dark:bg-[#3A1E1E] dark:text-[#FCA5A5]"
                    >
                      {calendarError || calendarStatus?.lastSyncError}
                    </div>
                  )}

                  {calendarNotice && (
                    <div
                      role="status"
                      data-testid="google-calendar-notice"
                      className="mt-3 rounded-lg border border-[#16A34A]/30 bg-[#F0FDF4] px-3.5 py-2.5 text-xs font-medium text-[#15803D] dark:bg-[#172E1E] dark:text-[#86EFAC]"
                    >
                      {calendarNotice}
                    </div>
                  )}

                  {calendarStatus?.connected ? (
                    <div className="mt-4 space-y-4">
                      <div className="space-y-2 rounded-xl border border-[#EFECE6] bg-[#FAF7F3] p-3.5 text-xs dark:border-[#2C2C2C] dark:bg-[#191919]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[#6B7280] dark:text-[#999999]">
                            Connected account
                          </span>
                          <span
                            data-testid="google-calendar-email"
                            className="font-semibold text-[#1F1F1F] dark:text-white"
                          >
                            {calendarStatus.connectedEmail || 'Primary Google Calendar'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[#6B7280] dark:text-[#999999]">Last synced</span>
                          <span
                            data-testid="google-calendar-last-synced"
                            className="font-medium text-[#1F1F1F] tabular-nums dark:text-white"
                          >
                            {formatLastSynced(calendarStatus.lastSyncedAt)}
                          </span>
                        </div>
                        {(calendarStatus.importedCount > 0 || calendarStatus.exportedCount > 0) && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[#6B7280] dark:text-[#999999]">
                              Linked events
                            </span>
                            <span className="font-medium text-[#1F1F1F] tabular-nums dark:text-white">
                              {calendarStatus.importedCount} imported · {calendarStatus.exportedCount}{' '}
                              exported
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          data-testid="google-calendar-sync-button"
                          disabled={calendarSyncing || calendarDisconnecting}
                          onClick={() => void handleSyncGoogleCalendar()}
                          className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[var(--dwp-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)] disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${calendarSyncing ? 'animate-spin' : ''}`}
                          />
                          <span>{calendarSyncing ? 'Syncing...' : 'Sync now'}</span>
                        </button>

                        <button
                          type="button"
                          data-testid="google-calendar-disconnect-button"
                          disabled={calendarSyncing || calendarDisconnecting}
                          onClick={() => void handleDisconnectGoogleCalendar()}
                          className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-[#EA5332]/40 bg-[#FEF2F2] px-4 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-60 dark:bg-[#3A1E1E] dark:text-[#FCA5A5] dark:hover:bg-[#4A2323]"
                        >
                          <Unlink className="h-3.5 w-3.5" />
                          <span>{calendarDisconnecting ? 'Disconnecting...' : 'Disconnect'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-3">
                      <p className="text-xs leading-relaxed text-[#4B5563] dark:text-[#CCCCCC]">
                        Connect your Google account to sync your primary Google Calendar with Daily
                        Work Planner. Imported calendar events appear in your Inbox, dated planner
                        tasks export automatically without duplicates, and tokens stay encrypted on
                        the server.
                      </p>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          data-testid="google-calendar-connect-button"
                          disabled={calendarConnecting || calendarLoading}
                          onClick={() => void handleConnectGoogleCalendar()}
                          className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[var(--dwp-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--dwp-accent-hover)] disabled:opacity-60"
                        >
                          <Calendar className="h-4 w-4" />
                          <span>
                            {calendarConnecting
                              ? 'Opening Google...'
                              : calendarLoading
                                ? 'Checking status...'
                                : 'Connect Google Calendar'}
                          </span>
                        </button>
                      </div>

                      {blockedAuthUrl && (
                        <div className="rounded-lg border border-[#E6E1DA] bg-[#FAF7F3] px-3.5 py-2.5 text-xs text-[#4B5563] dark:border-[#2C2C2C] dark:bg-[#191919] dark:text-[#CCCCCC]">
                          <p>Popup blocked by your browser. Continue authorization in a new tab:</p>
                          <a
                            href={blockedAuthUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1 font-semibold text-[var(--dwp-accent)] underline"
                          >
                            <span>Continue to Google Calendar consent</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    data-testid="google-calendar-testing-note"
                    className="mt-4 rounded-lg border border-[#EFECE6] bg-[#FAF7F3] px-3.5 py-2.5 text-xs leading-relaxed text-[#6B7280] dark:border-[#2C2C2C] dark:bg-[#191919] dark:text-[#999999]"
                  >
                    <strong className="font-semibold text-[#1F1F1F] dark:text-white">
                      Testing mode:
                    </strong>{' '}
                    {calendarStatus?.testingModeNote || DEFAULT_GOOGLE_CALENDAR_TESTING_NOTE}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
