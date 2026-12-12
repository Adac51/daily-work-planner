import type { SharedReminderAction, SharedReminderState } from '../utils/reminderSync';
import {
  normalizeUserSettings,
  SAVE_ERROR_MESSAGE,
  type UserPreferences,
  type UserSettings,
} from '../utils/syncErrors';
import { clearSessionToken, getAuthHeaders } from './authApi';
import { UnauthorizedError } from './plannerApi';

export type UserSettingsPatch = Partial<
  Omit<UserSettings, 'preferences' | 'updatedAt'> & {
    preferences: Partial<UserPreferences>;
  }
>;

export async function fetchSettings(): Promise<UserSettings> {
  const res = await fetch('/api/settings', {
    cache: 'no-store',
    credentials: 'include',
    headers: getAuthHeaders({ Accept: 'application/json' }),
  });
  if (res.status === 401) {
    clearSessionToken();
    throw new UnauthorizedError('Please sign in to load your settings.');
  }
  if (!res.ok) {
    throw new Error('Could not load settings from Netlify Database.');
  }
  const data = (await res.json()) as { settings?: Record<string, unknown> };
  return normalizeUserSettings(data.settings);
}

export async function saveSettings(patch: UserSettingsPatch): Promise<UserSettings> {
  try {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      credentials: 'include',
      headers: getAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify(patch),
    });
    if (res.status === 401) {
      clearSessionToken();
      throw new UnauthorizedError('Please sign in to save your settings.');
    }
    if (!res.ok) {
      throw new Error(SAVE_ERROR_MESSAGE);
    }
    const data = (await res.json()) as { settings?: Record<string, unknown> };
    return normalizeUserSettings(data.settings);
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new Error(SAVE_ERROR_MESSAGE);
  }
}

export async function fetchSharedReminderStates(): Promise<SharedReminderState[]> {
  const res = await fetch('/api/reminders/state', {
    cache: 'no-store',
    credentials: 'include',
    headers: getAuthHeaders({ Accept: 'application/json' }),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { states?: SharedReminderState[] };
  return Array.isArray(data.states) ? data.states : [];
}

export async function postSharedReminderAction(params: {
  reminderKey: string;
  taskId: string;
  action: SharedReminderAction;
  snoozedUntilMs?: number | null;
}): Promise<void> {
  const res = await fetch('/api/reminders/action', {
    method: 'POST',
    credentials: 'include',
    headers: getAuthHeaders({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    }),
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error(SAVE_ERROR_MESSAGE);
  }
}
