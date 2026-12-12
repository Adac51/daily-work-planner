import crypto from 'node:crypto';
import type { Task } from '../../../src/types/task.ts';
import {
  computeTaskCalendarSyncHash,
  googleEventToTaskPatch,
  taskToGoogleEventPayload,
  type GoogleCalendarEventResource,
} from '../../../src/utils/googleCalendarMapping.ts';
import { getDb, mapTaskRow } from './db.ts';
import {
  decryptCalendarToken,
  encryptCalendarToken,
  extractGcalStateNonceCookie,
  resolveGoogleCalendarRedirectUri,
  sha256Hex,
  timingSafeEqualHex,
} from './googleCalendarCrypto.ts';

export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

export const GOOGLE_CALENDAR_TESTING_NOTE =
  'Google Cloud OAuth is in External Testing mode — only approved Google Test Users added in Google Cloud Console can connect until Google verifies and publishes the app.';

export interface CalendarConnectionRecord {
  userId: string;
  provider: 'google';
  connectedEmail: string;
  calendarId: string;
  encryptedRefreshToken: string;
  encryptedAccessToken: string | null;
  tokenExpiresAt: string | null;
  scope: string;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  importedCount: number;
  exportedCount: number;
}

export interface PendingOAuthStateRecord {
  state: string;
  userId: string;
  nonceHash: string;
  redirectUri: string;
  expiresAt: string;
}

export interface CalendarEventLinkRecord {
  id: string;
  userId: string;
  taskId: string;
  googleCalendarId: string;
  googleEventId: string;
  origin: 'planner' | 'google';
  etag: string | null;
  syncHash: string;
}

export interface GoogleCalendarPublicStatus {
  configured: boolean;
  connected: boolean;
  connectedEmail: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  importedCount: number;
  exportedCount: number;
  testingModeNote: string;
}

export interface CalendarStoreAdapter {
  createPendingState(entry: PendingOAuthStateRecord): Promise<void>;
  consumePendingState(state: string): Promise<PendingOAuthStateRecord | null>;
  getConnection(userId: string): Promise<CalendarConnectionRecord | null>;
  upsertConnection(conn: Omit<CalendarConnectionRecord, 'provider'>): Promise<void>;
  updateAccessToken(
    userId: string,
    encryptedAccessToken: string,
    tokenExpiresAt: string
  ): Promise<void>;
  updateSyncOutcome(
    userId: string,
    patch: {
      lastSyncedAt?: string | null;
      lastSyncError?: string | null;
      importedCount?: number;
      exportedCount?: number;
    }
  ): Promise<void>;
  deleteConnection(userId: string): Promise<void>;
  listLinks(userId: string): Promise<CalendarEventLinkRecord[]>;
  getLinkByTaskId(userId: string, taskId: string): Promise<CalendarEventLinkRecord | null>;
  upsertLink(link: CalendarEventLinkRecord): Promise<void>;
  deleteLinkById(userId: string, id: string): Promise<void>;
  deleteLinkByTaskId(userId: string, taskId: string): Promise<void>;
  listUserTasks(userId: string): Promise<Task[]>;
  insertImportedTask(
    userId: string,
    patch: {
      title: string;
      notes: string;
      dueDate: string | null;
      dueTime: string | null;
      durationMinutes: number | null;
      googleEventId: string;
    }
  ): Promise<Task>;
  updateTaskFromCalendar(
    userId: string,
    taskId: string,
    patch: {
      title: string;
      notes: string;
      dueDate: string | null;
      dueTime: string | null;
      durationMinutes: number | null;
      googleEventId: string;
    }
  ): Promise<void>;
  setTaskGoogleEventId(userId: string, taskId: string, googleEventId: string | null): Promise<void>;
  deleteTaskById(userId: string, taskId: string): Promise<void>;
}

export function getGoogleOAuthCredentials(): {
  clientId: string;
  clientSecret: string;
  configured: boolean;
} {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
  };
}

function getDateWindow(): { timeMin: string; timeMax: string } {
  const now = Date.now();
  const past = new Date(now - 30 * 24 * 60 * 60 * 1000);
  const future = new Date(now + 180 * 24 * 60 * 60 * 1000);
  return {
    timeMin: past.toISOString(),
    timeMax: future.toISOString(),
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function getGoogleCalendarPublicStatus(
  store: CalendarStoreAdapter,
  userId: string
): Promise<GoogleCalendarPublicStatus> {
  const { configured } = getGoogleOAuthCredentials();
  const conn = await store.getConnection(userId);
  if (!conn) {
    return {
      configured,
      connected: false,
      connectedEmail: null,
      lastSyncedAt: null,
      lastSyncError: null,
      importedCount: 0,
      exportedCount: 0,
      testingModeNote: GOOGLE_CALENDAR_TESTING_NOTE,
    };
  }
  return {
    configured,
    connected: true,
    connectedEmail: conn.connectedEmail || null,
    lastSyncedAt: conn.lastSyncedAt,
    lastSyncError: conn.lastSyncError,
    importedCount: conn.importedCount,
    exportedCount: conn.exportedCount,
    testingModeNote: GOOGLE_CALENDAR_TESTING_NOTE,
  };
}

export async function startGoogleCalendarConnect(
  store: CalendarStoreAdapter,
  userId: string,
  req: Request
): Promise<{ url: string; nonce: string; redirectUri: string }> {
  const { clientId, configured } = getGoogleOAuthCredentials();
  if (!configured) {
    throw new Error(
      'Google Calendar server credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.'
    );
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const redirectUri = resolveGoogleCalendarRedirectUri(req);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  await store.createPendingState({
    state,
    userId,
    nonceHash: sha256Hex(nonce),
    redirectUri,
    expiresAt,
  });

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', GOOGLE_CALENDAR_SCOPES.join(' '));
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);

  return {
    url: authUrl.toString(),
    nonce,
    redirectUri,
  };
}

export function renderGoogleOAuthCallbackHtml(success: boolean, message?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'google_calendar' }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider: 'google_calendar',
        error: message || 'Google Calendar connection failed.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const displayText = success
    ? 'Google Calendar connected. This window will close automatically.'
    : message || 'Google Calendar connection could not be completed. You can close this window.';
  const escapedHtmlText = displayText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Google Calendar Connection</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #FEFDFC; color: #1F1F1F; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { max-width: 420px; border: 1px solid #EFECE6; border-radius: 14px; padding: 24px; background: #FFFFFF; text-align: center; }
      h1 { font-size: 16px; margin: 0 0 8px; }
      p { font-size: 13px; line-height: 1.5; color: #4B5563; margin: 0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${success ? 'Google Calendar Connected' : 'Connection Not Completed'}</h1>
      <p>${escapedHtmlText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          try {
            window.opener.postMessage(msg, window.location.origin);
          } catch (e) {}
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}

export async function completeGoogleCalendarCallback(
  store: CalendarStoreAdapter,
  req: Request
): Promise<{ success: boolean; status: number; message: string; userId?: string }> {
  const url = new URL(req.url);
  const oauthError = url.searchParams.get('error');
  const code = url.searchParams.get('code')?.trim() || '';
  const state = url.searchParams.get('state')?.trim() || '';
  const cookieNonce = extractGcalStateNonceCookie(req);

  const pending = state ? await store.consumePendingState(state) : null;

  if (oauthError) {
    const reason =
      oauthError === 'access_denied'
        ? 'Google Calendar authorization was cancelled or blocked (remember only approved Google Test Users can connect while in Testing mode).'
        : `Google OAuth returned an error: ${oauthError}`;
    return { success: false, status: 400, message: reason };
  }

  if (!state || !pending) {
    return {
      success: false,
      status: 400,
      message: 'OAuth session expired or invalid state token. Please try connecting again.',
    };
  }

  if (Date.parse(pending.expiresAt) <= Date.now()) {
    return {
      success: false,
      status: 400,
      message: 'OAuth connection request expired. Please click Connect Google Calendar again.',
    };
  }

  if (!cookieNonce || !timingSafeEqualHex(sha256Hex(cookieNonce), pending.nonceHash)) {
    return {
      success: false,
      status: 403,
      message:
        'Browser verification cookie did not match. Ensure cookies are enabled for this site and try connecting again.',
    };
  }

  if (!code) {
    return {
      success: false,
      status: 400,
      message: 'Missing Google authorization code.',
    };
  }

  const { clientId, clientSecret, configured } = getGoogleOAuthCredentials();
  if (!configured) {
    return {
      success: false,
      status: 500,
      message: 'Google Calendar server credentials are missing.',
    };
  }

  let tokenPayload: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  try {
    const tokenRes = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: pending.redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    tokenPayload = (await tokenRes.json().catch(() => ({}))) as typeof tokenPayload;
    if (!tokenRes.ok || !tokenPayload.access_token) {
      const detail =
        tokenPayload.error_description || tokenPayload.error || `HTTP ${tokenRes.status}`;
      return {
        success: false,
        status: 400,
        message: `Google token exchange failed (${detail}).`,
      };
    }
  } catch (err) {
    return {
      success: false,
      status: 500,
      message:
        err instanceof Error
          ? `Could not reach Google token endpoint: ${err.message}`
          : 'Could not reach Google token endpoint.',
    };
  }

  // Fetch connected primary calendar ID (email) using calendar.readonly
  let connectedEmail = '';
  try {
    const calRes = await fetchWithTimeout(
      'https://www.googleapis.com/calendar/v3/calendars/primary',
      {
        headers: {
          Authorization: `Bearer ${tokenPayload.access_token}`,
          Accept: 'application/json',
        },
      }
    );
    if (calRes.ok) {
      const calData = (await calRes.json().catch(() => ({}))) as { id?: string; summary?: string };
      connectedEmail = (calData.id || calData.summary || '').trim();
    }
  } catch {
    // Non-fatal fallback; refresh/access tokens are still valid
  }

  const existingConn = await store.getConnection(pending.userId);
  const refreshTokenPlain =
    tokenPayload.refresh_token ||
    (existingConn ? decryptCalendarToken(existingConn.encryptedRefreshToken) : null) ||
    '';

  if (!refreshTokenPlain) {
    return {
      success: false,
      status: 400,
      message:
        'Google did not issue an offline refresh token. Please remove app access in your Google Account permissions and reconnect.',
    };
  }

  const expiresInSec =
    typeof tokenPayload.expires_in === 'number' && tokenPayload.expires_in > 0
      ? tokenPayload.expires_in
      : 3600;
  const expiresAtIso = new Date(Date.now() + expiresInSec * 1000).toISOString();

  await store.upsertConnection({
    userId: pending.userId,
    connectedEmail: connectedEmail || existingConn?.connectedEmail || 'Connected Google Calendar',
    calendarId: 'primary',
    encryptedRefreshToken: encryptCalendarToken(refreshTokenPlain),
    encryptedAccessToken: encryptCalendarToken(tokenPayload.access_token),
    tokenExpiresAt: expiresAtIso,
    scope: tokenPayload.scope || GOOGLE_CALENDAR_SCOPES.join(' '),
    lastSyncedAt: existingConn?.lastSyncedAt ?? null,
    lastSyncError: null,
    importedCount: existingConn?.importedCount ?? 0,
    exportedCount: existingConn?.exportedCount ?? 0,
  });

  return {
    success: true,
    status: 200,
    message: 'Google Calendar connected.',
    userId: pending.userId,
  };
}

async function getValidAccessToken(
  store: CalendarStoreAdapter,
  conn: CalendarConnectionRecord
): Promise<string> {
  const nowPlusBuffer = Date.now() + 60 * 1000;
  const currentAccess = decryptCalendarToken(conn.encryptedAccessToken);
  if (
    currentAccess &&
    conn.tokenExpiresAt &&
    Date.parse(conn.tokenExpiresAt) > nowPlusBuffer
  ) {
    return currentAccess;
  }

  const refreshToken = decryptCalendarToken(conn.encryptedRefreshToken);
  if (!refreshToken) {
    throw new Error('Stored Google Calendar refresh token could not be decrypted. Please reconnect.');
  }

  const { clientId, clientSecret, configured } = getGoogleOAuthCredentials();
  if (!configured) {
    throw new Error('Google Calendar server credentials are missing.');
  }

  const refreshRes = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });

  const payload = (await refreshRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!refreshRes.ok || !payload.access_token) {
    const detail = payload.error_description || payload.error || `HTTP ${refreshRes.status}`;
    if (payload.error === 'invalid_grant') {
      throw new Error('Google Calendar authorization expired or was revoked. Please reconnect.');
    }
    throw new Error(`Could not refresh Google Calendar token (${detail}).`);
  }

  const expiresInSec =
    typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
  const nextExpiryIso = new Date(Date.now() + expiresInSec * 1000).toISOString();
  await store.updateAccessToken(
    conn.userId,
    encryptCalendarToken(payload.access_token),
    nextExpiryIso
  );
  return payload.access_token;
}

async function fetchPrimaryCalendarMeta(
  accessToken: string
): Promise<{ email: string; timeZone: string }> {
  const res = await fetchWithTimeout(
    'https://www.googleapis.com/calendar/v3/calendars/primary',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    }
  );
  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Could not read Google primary calendar (${res.status}): ${errBody.slice(0, 140)}`);
  }
  const data = (await res.json()) as { id?: string; timeZone?: string };
  return {
    email: (data.id || '').trim(),
    timeZone: (data.timeZone || 'UTC').trim() || 'UTC',
  };
}

async function fetchGoogleEventsWindow(accessToken: string): Promise<GoogleCalendarEventResource[]> {
  const { timeMin, timeMax } = getDateWindow();
  const collected: GoogleCalendarEventResource[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  while (pages < 4) {
    pages += 1;
    const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('showDeleted', 'true');
    url.searchParams.set('maxResults', '250');
    url.searchParams.set('timeMin', timeMin);
    url.searchParams.set('timeMax', timeMax);
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetchWithTimeout(url.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Could not fetch Google Calendar events (${res.status}): ${errBody.slice(0, 140)}`);
    }
    const data = (await res.json()) as {
      items?: GoogleCalendarEventResource[];
      nextPageToken?: string;
    };
    if (Array.isArray(data.items)) {
      collected.push(...data.items);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return collected;
}

export async function syncGoogleCalendarForUser(
  store: CalendarStoreAdapter,
  userId: string
): Promise<{
  status: GoogleCalendarPublicStatus;
  imported: number;
  exported: number;
  updated: number;
  removed: number;
}> {
  const conn = await store.getConnection(userId);
  if (!conn) {
    throw new Error('Google Calendar is not connected.');
  }

  try {
    const accessToken = await getValidAccessToken(store, conn);
    const meta = await fetchPrimaryCalendarMeta(accessToken);
    const timeZone = meta.timeZone || 'UTC';
    const events = await fetchGoogleEventsWindow(accessToken);

    const existingLinks = await store.listLinks(userId);
    const linkByEventId = new Map<string, CalendarEventLinkRecord>();
    const linkByTaskId = new Map<string, CalendarEventLinkRecord>();
    for (const link of existingLinks) {
      linkByEventId.set(link.googleEventId, link);
      linkByTaskId.set(link.taskId, link);
    }

    const userTasks = await store.listUserTasks(userId);
    const taskById = new Map<string, Task>();
    for (const t of userTasks) {
      taskById.set(t.id, t);
    }

    let imported = 0;
    let updated = 0;
    let removed = 0;
    let exported = 0;

    // 1. Import & reconcile Google Calendar events into planner Inbox without duplicates
    for (const ev of events) {
      const googleEventId = ev.id?.trim();
      if (!googleEventId) continue;

      const existingLink = linkByEventId.get(googleEventId);
      const linkedTask = existingLink ? taskById.get(existingLink.taskId) : undefined;

      if (ev.status === 'cancelled') {
        if (existingLink) {
          if (existingLink.origin === 'google' && linkedTask) {
            await store.deleteTaskById(userId, linkedTask.id);
            taskById.delete(linkedTask.id);
            removed += 1;
          } else if (linkedTask) {
            await store.setTaskGoogleEventId(userId, linkedTask.id, null);
          }
          await store.deleteLinkById(userId, existingLink.id);
          linkByEventId.delete(googleEventId);
          linkByTaskId.delete(existingLink.taskId);
        }
        continue;
      }

      const dwpTaskIdHint = ev.extendedProperties?.private?.dwpTaskId;
      if (!existingLink && dwpTaskIdHint && taskById.has(dwpTaskIdHint)) {
        // Event was originally exported from this planner task — link it without creating a duplicate
        const hintedTask = taskById.get(dwpTaskIdHint)!;
        const hash = computeTaskCalendarSyncHash(hintedTask);
        const recoveredLink: CalendarEventLinkRecord = {
          id: crypto.randomUUID(),
          userId,
          taskId: hintedTask.id,
          googleCalendarId: 'primary',
          googleEventId,
          origin: 'planner',
          etag: ev.etag ?? null,
          syncHash: hash,
        };
        await store.upsertLink(recoveredLink);
        await store.setTaskGoogleEventId(userId, hintedTask.id, googleEventId);
        linkByEventId.set(googleEventId, recoveredLink);
        linkByTaskId.set(hintedTask.id, recoveredLink);
        continue;
      }

      const mapped = googleEventToTaskPatch(ev, timeZone);
      const eventHash = computeTaskCalendarSyncHash({
        title: mapped.title,
        notes: mapped.notes,
        dueDate: mapped.dueDate,
        dueTime: mapped.dueTime,
        durationMinutes: mapped.durationMinutes,
        status: linkedTask?.status ?? 'todo',
      });

      if (!existingLink || !linkedTask) {
        if (existingLink && !linkedTask) {
          await store.deleteLinkById(userId, existingLink.id);
          linkByEventId.delete(googleEventId);
          linkByTaskId.delete(existingLink.taskId);
        }
        const createdTask = await store.insertImportedTask(userId, {
          ...mapped,
          googleEventId,
        });
        const newLink: CalendarEventLinkRecord = {
          id: crypto.randomUUID(),
          userId,
          taskId: createdTask.id,
          googleCalendarId: 'primary',
          googleEventId,
          origin: 'google',
          etag: ev.etag ?? null,
          syncHash: computeTaskCalendarSyncHash(createdTask),
        };
        await store.upsertLink(newLink);
        taskById.set(createdTask.id, createdTask);
        linkByEventId.set(googleEventId, newLink);
        linkByTaskId.set(createdTask.id, newLink);
        imported += 1;
        continue;
      }

      const localTaskHash = computeTaskCalendarSyncHash(linkedTask);
      // Only pull Google edits if the Google event changed relative to last sync AND local task didn't diverge
      if (eventHash !== existingLink.syncHash && localTaskHash === existingLink.syncHash) {
        await store.updateTaskFromCalendar(userId, linkedTask.id, {
          ...mapped,
          googleEventId,
        });
        const updatedTask: Task = {
          ...linkedTask,
          title: mapped.title,
          notes: mapped.notes,
          dueDate: mapped.dueDate,
          dueTime: mapped.dueTime,
          durationMinutes: mapped.durationMinutes,
        };
        taskById.set(linkedTask.id, updatedTask);
        const refreshedLink: CalendarEventLinkRecord = {
          ...existingLink,
          etag: ev.etag ?? existingLink.etag,
          syncHash: computeTaskCalendarSyncHash(updatedTask),
        };
        await store.upsertLink(refreshedLink);
        linkByEventId.set(googleEventId, refreshedLink);
        linkByTaskId.set(linkedTask.id, refreshedLink);
        updated += 1;
      }
    }

    // 2. Export new dated planner tasks & push local task edits to linked Google events
    for (const task of taskById.values()) {
      const existingLink = linkByTaskId.get(task.id);

      if (!task.dueDate) {
        // If due date was cleared locally and event was planner-created, remove from Google Calendar
        if (existingLink) {
          if (existingLink.origin === 'planner') {
            await deleteGoogleEventRemote(accessToken, existingLink.googleEventId);
          }
          await store.setTaskGoogleEventId(userId, task.id, null);
          await store.deleteLinkById(userId, existingLink.id);
        }
        continue;
      }

      const taskHash = computeTaskCalendarSyncHash(task);
      const payload = taskToGoogleEventPayload(task, timeZone);
      if (!payload) continue;

      if (!existingLink) {
        if (task.status === 'done') continue;
        const created = await insertGoogleEventRemote(accessToken, payload);
        if (created?.id) {
          const newLink: CalendarEventLinkRecord = {
            id: crypto.randomUUID(),
            userId,
            taskId: task.id,
            googleCalendarId: 'primary',
            googleEventId: created.id,
            origin: 'planner',
            etag: created.etag ?? null,
            syncHash: taskHash,
          };
          await store.upsertLink(newLink);
          await store.setTaskGoogleEventId(userId, task.id, created.id);
          exported += 1;
        }
      } else if (taskHash !== existingLink.syncHash) {
        const patched = await patchGoogleEventRemote(
          accessToken,
          existingLink.googleEventId,
          payload
        );
        if (patched) {
          await store.upsertLink({
            ...existingLink,
            etag: patched.etag ?? existingLink.etag,
            syncHash: taskHash,
          });
          updated += 1;
        }
      }
    }

    const totalLinks = await store.listLinks(userId);
    const totalImported = totalLinks.filter((l) => l.origin === 'google').length;
    const totalExported = totalLinks.filter((l) => l.origin === 'planner').length;
    const nowIso = new Date().toISOString();

    await store.updateSyncOutcome(userId, {
      lastSyncedAt: nowIso,
      lastSyncError: null,
      importedCount: totalImported,
      exportedCount: totalExported,
    });

    const status = await getGoogleCalendarPublicStatus(store, userId);
    return { status, imported, exported, updated, removed };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Google Calendar sync failed.';
    await store.updateSyncOutcome(userId, { lastSyncError: message }).catch(() => {});
    throw err;
  }
}

async function insertGoogleEventRemote(
  accessToken: string,
  payload: Record<string, unknown>
): Promise<GoogleCalendarEventResource | null> {
  const res = await fetchWithTimeout(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not export event to Google Calendar (${res.status}): ${txt.slice(0, 140)}`);
  }
  return (await res.json()) as GoogleCalendarEventResource;
}

async function patchGoogleEventRemote(
  accessToken: string,
  eventId: string,
  payload: Record<string, unknown>
): Promise<GoogleCalendarEventResource | null> {
  const res = await fetchWithTimeout(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  if (res.status === 404 || res.status === 410) {
    return null;
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not update Google Calendar event (${res.status}): ${txt.slice(0, 140)}`);
  }
  return (await res.json()) as GoogleCalendarEventResource;
}

async function deleteGoogleEventRemote(accessToken: string, eventId: string): Promise<void> {
  const res = await fetchWithTimeout(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Could not delete Google Calendar event (${res.status}): ${txt.slice(0, 140)}`);
  }
}

export async function pushTaskUpsertToGoogleCalendar(
  store: CalendarStoreAdapter,
  userId: string,
  task: Task
): Promise<void> {
  const conn = await store.getConnection(userId);
  if (!conn) return;

  try {
    const accessToken = await getValidAccessToken(store, conn);
    const existingLink = await store.getLinkByTaskId(userId, task.id);

    if (!task.dueDate) {
      if (existingLink) {
        if (existingLink.origin === 'planner') {
          await deleteGoogleEventRemote(accessToken, existingLink.googleEventId);
        }
        await store.setTaskGoogleEventId(userId, task.id, null);
        await store.deleteLinkById(userId, existingLink.id);
      }
      return;
    }

    const meta = await fetchPrimaryCalendarMeta(accessToken);
    const payload = taskToGoogleEventPayload(task, meta.timeZone || 'UTC');
    if (!payload) return;

    const hash = computeTaskCalendarSyncHash(task);
    if (!existingLink) {
      if (task.status === 'done') return;
      const created = await insertGoogleEventRemote(accessToken, payload);
      if (created?.id) {
        await store.upsertLink({
          id: crypto.randomUUID(),
          userId,
          taskId: task.id,
          googleCalendarId: 'primary',
          googleEventId: created.id,
          origin: 'planner',
          etag: created.etag ?? null,
          syncHash: hash,
        });
        await store.setTaskGoogleEventId(userId, task.id, created.id);
      }
    } else if (hash !== existingLink.syncHash) {
      const patched = await patchGoogleEventRemote(
        accessToken,
        existingLink.googleEventId,
        payload
      );
      if (patched) {
        await store.upsertLink({
          ...existingLink,
          etag: patched.etag ?? existingLink.etag,
          syncHash: hash,
        });
      }
    }

    const totalLinks = await store.listLinks(userId);
    await store.updateSyncOutcome(userId, {
      lastSyncedAt: new Date().toISOString(),
      lastSyncError: null,
      importedCount: totalLinks.filter((l) => l.origin === 'google').length,
      exportedCount: totalLinks.filter((l) => l.origin === 'planner').length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Auto-push to Google Calendar failed.';
    await store.updateSyncOutcome(userId, { lastSyncError: message }).catch(() => {});
  }
}

export async function pushTaskDeleteToGoogleCalendar(
  store: CalendarStoreAdapter,
  userId: string,
  taskId: string
): Promise<void> {
  const conn = await store.getConnection(userId);
  if (!conn) return;

  try {
    const existingLink = await store.getLinkByTaskId(userId, taskId);
    if (!existingLink) return;

    // Delete from Google Calendar ONLY when the planner exported the event; unlink imported Google events safely
    if (existingLink.origin === 'planner') {
      const accessToken = await getValidAccessToken(store, conn);
      await deleteGoogleEventRemote(accessToken, existingLink.googleEventId);
    }
    await store.deleteLinkByTaskId(userId, taskId);

    const totalLinks = await store.listLinks(userId);
    await store.updateSyncOutcome(userId, {
      lastSyncedAt: new Date().toISOString(),
      lastSyncError: null,
      importedCount: totalLinks.filter((l) => l.origin === 'google').length,
      exportedCount: totalLinks.filter((l) => l.origin === 'planner').length,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Could not update Google Calendar after task delete.';
    await store.updateSyncOutcome(userId, { lastSyncError: message }).catch(() => {});
  }
}

export async function disconnectGoogleCalendarForUser(
  store: CalendarStoreAdapter,
  userId: string
): Promise<GoogleCalendarPublicStatus> {
  const conn = await store.getConnection(userId);
  if (conn) {
    const refreshToken = decryptCalendarToken(conn.encryptedRefreshToken);
    const accessToken = decryptCalendarToken(conn.encryptedAccessToken);
    const tokenToRevoke = refreshToken || accessToken;
    if (tokenToRevoke) {
      await fetchWithTimeout(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
      ).catch(() => {});
    }
    await store.deleteConnection(userId);
  }
  return getGoogleCalendarPublicStatus(store, userId);
}

// ---------- Netlify Database (PostgreSQL) Store Adapter ----------

export function createPgCalendarStoreAdapter(): CalendarStoreAdapter {
  const { sql } = getDb();

  return {
    async createPendingState(entry) {
      await sql`DELETE FROM google_oauth_pending_states WHERE expires_at <= NOW()`;
      await sql`
        INSERT INTO google_oauth_pending_states (state, user_id, nonce_hash, redirect_uri, expires_at)
        VALUES (${entry.state}, ${entry.userId}, ${entry.nonceHash}, ${entry.redirectUri}, ${entry.expiresAt})
      `;
    },

    async consumePendingState(state) {
      const rows = await sql`
        DELETE FROM google_oauth_pending_states
        WHERE state = ${state}
        RETURNING state, user_id, nonce_hash, redirect_uri, expires_at
      `;
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        state: String(row.state),
        userId: String(row.user_id),
        nonceHash: String(row.nonce_hash),
        redirectUri: String(row.redirect_uri),
        expiresAt:
          row.expires_at instanceof Date
            ? row.expires_at.toISOString()
            : new Date(String(row.expires_at)).toISOString(),
      };
    },

    async getConnection(userId) {
      const rows = await sql`
        SELECT user_id, provider, connected_email, calendar_id, encrypted_refresh_token, encrypted_access_token, token_expires_at, scope, last_synced_at, last_sync_error, imported_count, exported_count
        FROM google_calendar_connections
        WHERE user_id = ${userId}
        LIMIT 1
      `;
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        userId: String(row.user_id),
        provider: 'google',
        connectedEmail: String(row.connected_email ?? ''),
        calendarId: String(row.calendar_id ?? 'primary'),
        encryptedRefreshToken: String(row.encrypted_refresh_token ?? ''),
        encryptedAccessToken: row.encrypted_access_token ? String(row.encrypted_access_token) : null,
        tokenExpiresAt: row.token_expires_at
          ? row.token_expires_at instanceof Date
            ? row.token_expires_at.toISOString()
            : new Date(String(row.token_expires_at)).toISOString()
          : null,
        scope: String(row.scope ?? ''),
        lastSyncedAt: row.last_synced_at
          ? row.last_synced_at instanceof Date
            ? row.last_synced_at.toISOString()
            : new Date(String(row.last_synced_at)).toISOString()
          : null,
        lastSyncError: row.last_sync_error ? String(row.last_sync_error) : null,
        importedCount: Number(row.imported_count ?? 0),
        exportedCount: Number(row.exported_count ?? 0),
      };
    },

    async upsertConnection(conn) {
      await sql`
        INSERT INTO google_calendar_connections (
          user_id, provider, connected_email, calendar_id, encrypted_refresh_token, encrypted_access_token, token_expires_at, scope, last_synced_at, last_sync_error, imported_count, exported_count, updated_at
        )
        VALUES (
          ${conn.userId},
          'google',
          ${conn.connectedEmail},
          ${conn.calendarId},
          ${conn.encryptedRefreshToken},
          ${conn.encryptedAccessToken},
          ${conn.tokenExpiresAt},
          ${conn.scope},
          ${conn.lastSyncedAt},
          ${conn.lastSyncError},
          ${conn.importedCount},
          ${conn.exportedCount},
          NOW()
        )
        ON CONFLICT (user_id) DO UPDATE SET
          connected_email = EXCLUDED.connected_email,
          calendar_id = EXCLUDED.calendar_id,
          encrypted_refresh_token = EXCLUDED.encrypted_refresh_token,
          encrypted_access_token = EXCLUDED.encrypted_access_token,
          token_expires_at = EXCLUDED.token_expires_at,
          scope = EXCLUDED.scope,
          last_sync_error = EXCLUDED.last_sync_error,
          updated_at = NOW()
      `;
    },

    async updateAccessToken(userId, encryptedAccessToken, tokenExpiresAt) {
      await sql`
        UPDATE google_calendar_connections
        SET encrypted_access_token = ${encryptedAccessToken},
            token_expires_at = ${tokenExpiresAt},
            updated_at = NOW()
        WHERE user_id = ${userId}
      `;
    },

    async updateSyncOutcome(userId, patch) {
      const existing = await this.getConnection(userId);
      if (!existing) return;
      await sql`
        UPDATE google_calendar_connections
        SET last_synced_at = ${'lastSyncedAt' in patch ? patch.lastSyncedAt ?? null : existing.lastSyncedAt},
            last_sync_error = ${'lastSyncError' in patch ? patch.lastSyncError ?? null : existing.lastSyncError},
            imported_count = ${patch.importedCount ?? existing.importedCount},
            exported_count = ${patch.exportedCount ?? existing.exportedCount},
            updated_at = NOW()
        WHERE user_id = ${userId}
      `;
    },

    async deleteConnection(userId) {
      await sql`UPDATE tasks SET google_event_id = NULL WHERE user_id = ${userId} AND google_event_id IS NOT NULL`;
      await sql`DELETE FROM calendar_event_links WHERE user_id = ${userId}`;
      await sql`DELETE FROM google_calendar_connections WHERE user_id = ${userId}`;
    },

    async listLinks(userId) {
      const rows = await sql`
        SELECT id, user_id, task_id, google_calendar_id, google_event_id, origin, etag, sync_hash
        FROM calendar_event_links
        WHERE user_id = ${userId}
      `;
      return rows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        taskId: String(row.task_id),
        googleCalendarId: String(row.google_calendar_id ?? 'primary'),
        googleEventId: String(row.google_event_id),
        origin: row.origin === 'google' ? 'google' : 'planner',
        etag: row.etag ? String(row.etag) : null,
        syncHash: String(row.sync_hash ?? ''),
      }));
    },

    async getLinkByTaskId(userId, taskId) {
      const rows = await sql`
        SELECT id, user_id, task_id, google_calendar_id, google_event_id, origin, etag, sync_hash
        FROM calendar_event_links
        WHERE user_id = ${userId} AND task_id = ${taskId}
        LIMIT 1
      `;
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        id: String(row.id),
        userId: String(row.user_id),
        taskId: String(row.task_id),
        googleCalendarId: String(row.google_calendar_id ?? 'primary'),
        googleEventId: String(row.google_event_id),
        origin: row.origin === 'google' ? 'google' : 'planner',
        etag: row.etag ? String(row.etag) : null,
        syncHash: String(row.sync_hash ?? ''),
      };
    },

    async upsertLink(link) {
      await sql`
        INSERT INTO calendar_event_links (
          id, user_id, task_id, google_calendar_id, google_event_id, origin, etag, sync_hash, updated_at
        )
        VALUES (
          ${link.id},
          ${link.userId},
          ${link.taskId},
          ${link.googleCalendarId},
          ${link.googleEventId},
          ${link.origin},
          ${link.etag},
          ${link.syncHash},
          NOW()
        )
        ON CONFLICT (user_id, task_id) DO UPDATE SET
          google_calendar_id = EXCLUDED.google_calendar_id,
          google_event_id = EXCLUDED.google_event_id,
          origin = EXCLUDED.origin,
          etag = EXCLUDED.etag,
          sync_hash = EXCLUDED.sync_hash,
          updated_at = NOW()
      `;
    },

    async deleteLinkById(userId, id) {
      await sql`DELETE FROM calendar_event_links WHERE id = ${id} AND user_id = ${userId}`;
    },

    async deleteLinkByTaskId(userId, taskId) {
      await sql`DELETE FROM calendar_event_links WHERE task_id = ${taskId} AND user_id = ${userId}`;
    },

    async listUserTasks(userId) {
      const rows = await sql`
        SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
        FROM tasks
        WHERE user_id = ${userId}
      `;
      return rows.map((row) => mapTaskRow(row as Record<string, unknown>));
    },

    async insertImportedTask(userId, patch) {
      const id = crypto.randomUUID();
      const rows = await sql`
        INSERT INTO tasks (
          id, user_id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, google_event_id
        )
        VALUES (
          ${id},
          ${userId},
          ${patch.title.slice(0, 300)},
          ${patch.notes.slice(0, 4000)},
          ${patch.dueDate},
          ${patch.dueTime},
          ${null},
          'none',
          ${false},
          ${false},
          'None',
          'Inbox',
          ${null},
          ${patch.durationMinutes},
          'todo',
          CAST('[]' AS jsonb),
          ${patch.googleEventId}
        )
        RETURNING id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
      `;
      return mapTaskRow(rows[0] as Record<string, unknown>);
    },

    async updateTaskFromCalendar(userId, taskId, patch) {
      await sql`
        UPDATE tasks
        SET title = ${patch.title.slice(0, 300)},
            notes = ${patch.notes.slice(0, 4000)},
            due_date = ${patch.dueDate},
            due_time = ${patch.dueTime},
            duration_minutes = ${patch.durationMinutes},
            google_event_id = ${patch.googleEventId},
            updated_at = NOW()
        WHERE id = ${taskId} AND user_id = ${userId}
      `;
    },

    async setTaskGoogleEventId(userId, taskId, googleEventId) {
      await sql`
        UPDATE tasks
        SET google_event_id = ${googleEventId}
        WHERE id = ${taskId} AND user_id = ${userId}
      `;
    },

    async deleteTaskById(userId, taskId) {
      await sql`DELETE FROM reminder_states WHERE task_id = ${taskId} AND user_id = ${userId}`;
      await sql`DELETE FROM tasks WHERE id = ${taskId} AND user_id = ${userId}`;
    },
  };
}
