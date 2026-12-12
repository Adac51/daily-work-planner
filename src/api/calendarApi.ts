import { clearSessionToken, getAuthHeaders } from './authApi';
import { UnauthorizedError } from './plannerApi';

export interface GoogleCalendarStatus {
  configured: boolean;
  connected: boolean;
  connectedEmail: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  importedCount: number;
  exportedCount: number;
  testingModeNote: string;
}

export interface GoogleCalendarSyncResult {
  status: GoogleCalendarStatus;
  imported: number;
  exported: number;
  updated: number;
  removed: number;
}

export class CalendarSyncError extends Error {
  status?: GoogleCalendarStatus;

  constructor(message: string, status?: GoogleCalendarStatus) {
    super(message);
    this.name = 'CalendarSyncError';
    this.status = status;
  }
}

export const DEFAULT_GOOGLE_CALENDAR_TESTING_NOTE =
  'Google Cloud OAuth is in External Testing mode — only approved Google Test Users added in Google Cloud Console can connect until Google verifies and publishes the app.';

export async function fetchGoogleCalendarStatus(): Promise<GoogleCalendarStatus> {
  const res = await fetch('/api/calendar/google/status', {
    cache: 'no-store',
    credentials: 'include',
    headers: getAuthHeaders({ Accept: 'application/json' }),
  });
  if (res.status === 401) {
    clearSessionToken();
    throw new UnauthorizedError('Please sign in to check Google Calendar status.');
  }
  const data = (await res.json().catch(() => ({}))) as Partial<GoogleCalendarStatus> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Could not load Google Calendar status.');
  }
  return {
    configured: Boolean(data.configured),
    connected: Boolean(data.connected),
    connectedEmail: data.connectedEmail ?? null,
    lastSyncedAt: data.lastSyncedAt ?? null,
    lastSyncError: data.lastSyncError ?? null,
    importedCount: typeof data.importedCount === 'number' ? data.importedCount : 0,
    exportedCount: typeof data.exportedCount === 'number' ? data.exportedCount : 0,
    testingModeNote: data.testingModeNote || DEFAULT_GOOGLE_CALENDAR_TESTING_NOTE,
  };
}

export async function getGoogleCalendarConnectUrl(): Promise<{
  url: string;
  redirectUri: string;
}> {
  const res = await fetch('/api/calendar/google/connect?mode=json', {
    cache: 'no-store',
    credentials: 'include',
    headers: getAuthHeaders({ Accept: 'application/json' }),
  });
  if (res.status === 401) {
    clearSessionToken();
    throw new UnauthorizedError('Please sign in to connect Google Calendar.');
  }
  const data = (await res.json().catch(() => ({}))) as {
    url?: string;
    redirectUri?: string;
    error?: string;
  };
  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Google Calendar connect is unavailable right now.');
  }
  return {
    url: data.url,
    redirectUri: data.redirectUri || '',
  };
}

export async function syncGoogleCalendarNow(): Promise<GoogleCalendarSyncResult> {
  const res = await fetch('/api/calendar/google/sync', {
    method: 'POST',
    credentials: 'include',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }),
    body: JSON.stringify({}),
  });
  if (res.status === 401) {
    clearSessionToken();
    throw new UnauthorizedError('Please sign in to sync Google Calendar.');
  }
  const data = (await res.json().catch(() => ({}))) as Partial<GoogleCalendarSyncResult> & {
    error?: string;
    status?: GoogleCalendarStatus;
  };
  if (!res.ok || !data.status) {
    throw new CalendarSyncError(
      data.error || 'Google Calendar sync failed.',
      data.status
    );
  }
  return {
    status: data.status,
    imported: typeof data.imported === 'number' ? data.imported : 0,
    exported: typeof data.exported === 'number' ? data.exported : 0,
    updated: typeof data.updated === 'number' ? data.updated : 0,
    removed: typeof data.removed === 'number' ? data.removed : 0,
  };
}

export async function disconnectGoogleCalendar(): Promise<GoogleCalendarStatus> {
  const res = await fetch('/api/calendar/google/disconnect', {
    method: 'POST',
    credentials: 'include',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }),
    body: JSON.stringify({}),
  });
  if (res.status === 401) {
    clearSessionToken();
    throw new UnauthorizedError('Please sign in to disconnect Google Calendar.');
  }
  const data = (await res.json().catch(() => ({}))) as Partial<GoogleCalendarStatus> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Could not disconnect Google Calendar.');
  }
  return {
    configured: Boolean(data.configured),
    connected: Boolean(data.connected),
    connectedEmail: data.connectedEmail ?? null,
    lastSyncedAt: data.lastSyncedAt ?? null,
    lastSyncError: data.lastSyncError ?? null,
    importedCount: typeof data.importedCount === 'number' ? data.importedCount : 0,
    exportedCount: typeof data.exportedCount === 'number' ? data.exportedCount : 0,
    testingModeNote: data.testingModeNote || DEFAULT_GOOGLE_CALENDAR_TESTING_NOTE,
  };
}
