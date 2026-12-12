import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import {
  buildClearSessionCookieHeader,
  buildSessionSetCookieHeader,
  extractAuthCredentials,
  generateSessionToken,
  getSessionExpiryIso,
  hashSessionToken,
  isMutationCsrfSafe,
  mapUserRow,
  verifyFirebaseIdToken,
} from './netlify/functions/lib/auth.ts';
import { mapSettingsRow } from './netlify/functions/lib/db.ts';
import {
  buildClearGcalStateNonceCookieHeader,
  buildGcalStateNonceSetCookieHeader,
} from './netlify/functions/lib/googleCalendarCrypto.ts';
import {
  completeGoogleCalendarCallback,
  disconnectGoogleCalendarForUser,
  getGoogleCalendarPublicStatus,
  pushTaskDeleteToGoogleCalendar,
  pushTaskUpsertToGoogleCalendar,
  renderGoogleOAuthCallbackHtml,
  startGoogleCalendarConnect,
  syncGoogleCalendarForUser,
  type CalendarStoreAdapter,
} from './netlify/functions/lib/googleCalendarService.ts';
import type { AuthUser } from './src/types/auth.ts';
import type {
  Category,
  Priority,
  RepeatRule,
  SidebarCounts,
  Subtask,
  Task,
  TaskStatus,
} from './src/types/task.ts';
import { getNextRepeatDueDate, resetSubtasksForNextOccurrence } from './src/utils/recurrence.ts';
import type { SharedReminderAction, SharedReminderState } from './src/utils/reminderSync.ts';
import { normalizeUserSettings } from './src/utils/syncErrors.ts';
import { parseTaskQueryParams } from './src/utils/taskQuery.ts';

function resolveWritableDataDir(): string {
  const preferred = path.resolve(process.cwd(), '.local-data');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    const probe = path.join(preferred, '.write-probe');
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'daily-work-planner-data');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = resolveWritableDataDir();
const BLOBS_DIR = path.join(DATA_DIR, 'blobs');
const DB_PATH = path.join(DATA_DIR, 'planner.db');

const VALID_PRIORITIES = new Set<Priority>(['High', 'Medium', 'Low', 'None']);
const VALID_CATEGORIES = new Set<Category>([
  'Inbox',
  'Getting Started',
  'Work',
  'School',
  'Personal',
  'Errand',
]);
const VALID_STATUSES = new Set<TaskStatus>(['todo', 'doing', 'done']);
const VALID_REPEATS = new Set<RepeatRule>(['none', 'daily', 'weekly']);
const ALLOWED_MIME_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_THUMB_BYTES = 512 * 1024;

function inferMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

function initLocalSqlite(): DatabaseSync {
  fs.mkdirSync(BLOBS_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT,
      google_sub TEXT UNIQUE,
      auth_provider TEXT NOT NULL DEFAULT 'email',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY,
      theme_mode TEXT NOT NULL DEFAULT 'light',
      theme_palette TEXT NOT NULL DEFAULT 'daily',
      dark_mode INTEGER NOT NULL DEFAULT 0,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      sort_by TEXT NOT NULL DEFAULT 'dueDate',
      preferences TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photos (
      key TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_photos_user_id ON photos (user_id);

    CREATE TABLE IF NOT EXISTS reminder_states (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      reminder_key TEXT NOT NULL,
      task_id TEXT NOT NULL,
      action TEXT NOT NULL DEFAULT 'active',
      snoozed_until_ms INTEGER,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, reminder_key)
    );
    CREATE INDEX IF NOT EXISTS idx_reminder_states_user ON reminder_states (user_id);

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      due_date TEXT,
      due_time TEXT,
      reminder_time TEXT,
      repeat_rule TEXT NOT NULL DEFAULT 'none',
      is_focus INTEGER NOT NULL DEFAULT 0,
      recurrence_spawned INTEGER NOT NULL DEFAULT 0,
      priority TEXT NOT NULL DEFAULT 'None',
      category TEXT NOT NULL DEFAULT 'Inbox',
      label TEXT,
      duration_minutes INTEGER,
      status TEXT NOT NULL DEFAULT 'todo',
      subtasks TEXT NOT NULL DEFAULT '[]',
      photo_key TEXT,
      photo_mime TEXT,
      photo_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const columns = db.prepare(`PRAGMA table_info(tasks)`).all() as Array<{ name?: string }>;
  const colNames = new Set(columns.map((col) => col.name));
  if (!colNames.has('user_id')) db.exec(`ALTER TABLE tasks ADD COLUMN user_id TEXT`);
  if (!colNames.has('label')) db.exec(`ALTER TABLE tasks ADD COLUMN label TEXT`);
  if (!colNames.has('duration_minutes')) db.exec(`ALTER TABLE tasks ADD COLUMN duration_minutes INTEGER`);
  if (!colNames.has('photo_url')) db.exec(`ALTER TABLE tasks ADD COLUMN photo_url TEXT`);
  if (!colNames.has('reminder_time')) db.exec(`ALTER TABLE tasks ADD COLUMN reminder_time TEXT`);
  if (!colNames.has('repeat_rule')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN repeat_rule TEXT NOT NULL DEFAULT 'none'`);
  }
  if (!colNames.has('is_focus')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN is_focus INTEGER NOT NULL DEFAULT 0`);
  }
  if (!colNames.has('recurrence_spawned')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN recurrence_spawned INTEGER NOT NULL DEFAULT 0`);
  }
  if (!colNames.has('google_event_id')) {
    db.exec(`ALTER TABLE tasks ADD COLUMN google_event_id TEXT`);
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks (user_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_due ON tasks (user_id, due_date, due_time);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks (user_id, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_updated ON tasks (user_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_user_google_event ON tasks (user_id, google_event_id);

    CREATE TABLE IF NOT EXISTS google_calendar_connections (
      user_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'google',
      connected_email TEXT NOT NULL DEFAULT '',
      calendar_id TEXT NOT NULL DEFAULT 'primary',
      encrypted_refresh_token TEXT NOT NULL,
      encrypted_access_token TEXT,
      token_expires_at TEXT,
      scope TEXT NOT NULL DEFAULT '',
      last_synced_at TEXT,
      last_sync_error TEXT,
      imported_count INTEGER NOT NULL DEFAULT 0,
      exported_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS google_oauth_pending_states (
      state TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      nonce_hash TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_gcal_pending_expires ON google_oauth_pending_states (expires_at);

    CREATE TABLE IF NOT EXISTS calendar_event_links (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      google_calendar_id TEXT NOT NULL DEFAULT 'primary',
      google_event_id TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'planner',
      etag TEXT,
      sync_hash TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, google_calendar_id, google_event_id),
      UNIQUE (user_id, task_id)
    );
    CREATE INDEX IF NOT EXISTS idx_calendar_links_user ON calendar_event_links (user_id);
  `);

  return db;
}

function createSqliteCalendarStoreAdapter(db: DatabaseSync): CalendarStoreAdapter {
  return {
    async createPendingState(entry) {
      const nowIso = new Date().toISOString();
      db.prepare(`DELETE FROM google_oauth_pending_states WHERE expires_at <= ?`).run(nowIso);
      db.prepare(
        `INSERT INTO google_oauth_pending_states (state, user_id, nonce_hash, redirect_uri, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(entry.state, entry.userId, entry.nonceHash, entry.redirectUri, entry.expiresAt, nowIso);
    },

    async consumePendingState(state) {
      const row = db
        .prepare(
          `SELECT state, user_id, nonce_hash, redirect_uri, expires_at
           FROM google_oauth_pending_states WHERE state = ? LIMIT 1`
        )
        .get(state) as Record<string, unknown> | undefined;
      if (!row) return null;
      db.prepare(`DELETE FROM google_oauth_pending_states WHERE state = ?`).run(state);
      return {
        state: String(row.state),
        userId: String(row.user_id),
        nonceHash: String(row.nonce_hash),
        redirectUri: String(row.redirect_uri),
        expiresAt: String(row.expires_at),
      };
    },

    async getConnection(userId) {
      const row = db
        .prepare(`SELECT * FROM google_calendar_connections WHERE user_id = ? LIMIT 1`)
        .get(userId) as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        userId: String(row.user_id),
        provider: 'google',
        connectedEmail: String(row.connected_email ?? ''),
        calendarId: String(row.calendar_id ?? 'primary'),
        encryptedRefreshToken: String(row.encrypted_refresh_token ?? ''),
        encryptedAccessToken: row.encrypted_access_token ? String(row.encrypted_access_token) : null,
        tokenExpiresAt: row.token_expires_at ? String(row.token_expires_at) : null,
        scope: String(row.scope ?? ''),
        lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
        lastSyncError: row.last_sync_error ? String(row.last_sync_error) : null,
        importedCount: Number(row.imported_count ?? 0),
        exportedCount: Number(row.exported_count ?? 0),
      };
    },

    async upsertConnection(conn) {
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO google_calendar_connections (
          user_id, provider, connected_email, calendar_id, encrypted_refresh_token, encrypted_access_token, token_expires_at, scope, last_synced_at, last_sync_error, imported_count, exported_count, created_at, updated_at
        ) VALUES (?, 'google', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id) DO UPDATE SET
          connected_email = excluded.connected_email,
          calendar_id = excluded.calendar_id,
          encrypted_refresh_token = excluded.encrypted_refresh_token,
          encrypted_access_token = excluded.encrypted_access_token,
          token_expires_at = excluded.token_expires_at,
          scope = excluded.scope,
          last_sync_error = excluded.last_sync_error,
          updated_at = excluded.updated_at`
      ).run(
        conn.userId,
        conn.connectedEmail,
        conn.calendarId,
        conn.encryptedRefreshToken,
        conn.encryptedAccessToken,
        conn.tokenExpiresAt,
        conn.scope,
        conn.lastSyncedAt,
        conn.lastSyncError,
        conn.importedCount,
        conn.exportedCount,
        nowIso,
        nowIso
      );
    },

    async updateAccessToken(userId, encryptedAccessToken, tokenExpiresAt) {
      db.prepare(
        `UPDATE google_calendar_connections SET encrypted_access_token = ?, token_expires_at = ?, updated_at = ? WHERE user_id = ?`
      ).run(encryptedAccessToken, tokenExpiresAt, new Date().toISOString(), userId);
    },

    async updateSyncOutcome(userId, patch) {
      const existing = await this.getConnection(userId);
      if (!existing) return;
      db.prepare(
        `UPDATE google_calendar_connections
         SET last_synced_at = ?, last_sync_error = ?, imported_count = ?, exported_count = ?, updated_at = ?
         WHERE user_id = ?`
      ).run(
        'lastSyncedAt' in patch ? (patch.lastSyncedAt ?? null) : existing.lastSyncedAt,
        'lastSyncError' in patch ? (patch.lastSyncError ?? null) : existing.lastSyncError,
        patch.importedCount ?? existing.importedCount,
        patch.exportedCount ?? existing.exportedCount,
        new Date().toISOString(),
        userId
      );
    },

    async deleteConnection(userId) {
      db.prepare(`UPDATE tasks SET google_event_id = NULL WHERE user_id = ? AND google_event_id IS NOT NULL`).run(userId);
      db.prepare(`DELETE FROM calendar_event_links WHERE user_id = ?`).run(userId);
      db.prepare(`DELETE FROM google_calendar_connections WHERE user_id = ?`).run(userId);
    },

    async listLinks(userId) {
      const rows = db
        .prepare(`SELECT * FROM calendar_event_links WHERE user_id = ?`)
        .all(userId) as Array<Record<string, unknown>>;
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
      const row = db
        .prepare(`SELECT * FROM calendar_event_links WHERE user_id = ? AND task_id = ? LIMIT 1`)
        .get(userId, taskId) as Record<string, unknown> | undefined;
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
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO calendar_event_links (
          id, user_id, task_id, google_calendar_id, google_event_id, origin, etag, sync_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, task_id) DO UPDATE SET
          google_calendar_id = excluded.google_calendar_id,
          google_event_id = excluded.google_event_id,
          origin = excluded.origin,
          etag = excluded.etag,
          sync_hash = excluded.sync_hash,
          updated_at = excluded.updated_at`
      ).run(
        link.id,
        link.userId,
        link.taskId,
        link.googleCalendarId,
        link.googleEventId,
        link.origin,
        link.etag,
        link.syncHash,
        nowIso
      );
    },

    async deleteLinkById(userId, id) {
      db.prepare(`DELETE FROM calendar_event_links WHERE id = ? AND user_id = ?`).run(id, userId);
    },

    async deleteLinkByTaskId(userId, taskId) {
      db.prepare(`DELETE FROM calendar_event_links WHERE task_id = ? AND user_id = ?`).run(taskId, userId);
    },

    async listUserTasks(userId) {
      const rows = db
        .prepare(`SELECT * FROM tasks WHERE user_id = ?`)
        .all(userId) as Array<Record<string, unknown>>;
      return rows.map((row) => mapSqliteRow(row));
    },

    async insertImportedTask(userId, patch) {
      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      db.prepare(
        `INSERT INTO tasks (
          id, user_id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, google_event_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, 'none', 0, 0, 'None', 'Inbox', NULL, ?, 'todo', '[]', ?, ?, ?)`
      ).run(
        id,
        userId,
        patch.title.slice(0, 300),
        patch.notes.slice(0, 4000),
        patch.dueDate,
        patch.dueTime,
        patch.durationMinutes,
        patch.googleEventId,
        nowIso,
        nowIso
      );
      const created = db
        .prepare(`SELECT * FROM tasks WHERE id = ? AND user_id = ?`)
        .get(id, userId) as Record<string, unknown>;
      return mapSqliteRow(created);
    },

    async updateTaskFromCalendar(userId, taskId, patch) {
      db.prepare(
        `UPDATE tasks
         SET title = ?, notes = ?, due_date = ?, due_time = ?, duration_minutes = ?, google_event_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(
        patch.title.slice(0, 300),
        patch.notes.slice(0, 4000),
        patch.dueDate,
        patch.dueTime,
        patch.durationMinutes,
        patch.googleEventId,
        new Date().toISOString(),
        taskId,
        userId
      );
    },

    async setTaskGoogleEventId(userId, taskId, googleEventId) {
      db.prepare(`UPDATE tasks SET google_event_id = ? WHERE id = ? AND user_id = ?`).run(
        googleEventId,
        taskId,
        userId
      );
    },

    async deleteTaskById(userId, taskId) {
      db.prepare(`DELETE FROM reminder_states WHERE task_id = ? AND user_id = ?`).run(taskId, userId);
      db.prepare(`DELETE FROM tasks WHERE id = ? AND user_id = ?`).run(taskId, userId);
    },
  };
}

function mapSqliteRow(row: Record<string, unknown>): Task {
  let subtasks: Subtask[] = [];
  if (typeof row.subtasks === 'string') {
    try {
      const parsed = JSON.parse(row.subtasks);
      if (Array.isArray(parsed)) {
        subtasks = parsed.map((st) => ({
          id: String(st.id),
          title: String(st.title ?? ''),
          done: Boolean(st.done),
        }));
      }
    } catch {
      subtasks = [];
    }
  }

  const rawRepeat = typeof row.repeat_rule === 'string' ? row.repeat_rule : 'none';
  const repeat: RepeatRule = rawRepeat === 'daily' || rawRepeat === 'weekly' ? rawRepeat : 'none';

  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    notes: String(row.notes ?? ''),
    dueDate: row.due_date ? String(row.due_date) : null,
    dueTime: row.due_time ? String(row.due_time) : null,
    reminderTime: row.reminder_time ? String(row.reminder_time) : null,
    repeat,
    isFocus: Boolean(row.is_focus),
    recurrenceSpawned: Boolean(row.recurrence_spawned),
    priority: (row.priority as Priority) ?? 'None',
    category: (row.category as Category) ?? 'Inbox',
    label: row.label ? String(row.label) : null,
    durationMinutes:
      typeof row.duration_minutes === 'number' && Number.isFinite(row.duration_minutes)
        ? row.duration_minutes
        : null,
    status: (row.status as TaskStatus) ?? 'todo',
    subtasks,
    photoKey: row.photo_key ? String(row.photo_key) : null,
    photoMime: row.photo_mime ? String(row.photo_mime) : null,
    photoUrl: row.photo_url
      ? String(row.photo_url)
      : row.photo_key
        ? `/api/photos/${encodeURIComponent(String(row.photo_key))}`
        : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function sanitizeSubtasks(raw: unknown): Subtask[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
      title: typeof item.title === 'string' ? item.title.trim().slice(0, 300) : '',
      done: Boolean(item.done),
    }))
    .filter((st) => st.title.length > 0);
}

function sanitizeDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function sanitizeTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^\d{2}:\d{2}$/.test(trimmed) ? trimmed : null;
}

function sanitizePhotoKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^[a-zA-Z0-9._-]+$/.test(trimmed) ? trimmed : null;
}

function sanitizeLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 40);
  return trimmed || null;
}

function sanitizeDuration(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded > 0 && rounded <= 1440 ? rounded : null;
}

function resolveSafeBlobPath(key: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(key)) return null;
  const resolved = path.resolve(BLOBS_DIR, key);
  if (!resolved.startsWith(BLOBS_DIR + path.sep)) return null;
  return resolved;
}

function toWebRequest(req: express.Request): Request {
  const proto = req.protocol || 'http';
  const origin = `${proto}://${req.headers.host || `localhost:${PORT}`}`;
  const fullUrl = new URL(req.originalUrl, origin).toString();
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers.set(k, v);
    else if (Array.isArray(v)) headers.set(k, v.join(', '));
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(fullUrl, {
    method: req.method,
    headers,
    body: hasBody && Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : undefined,
  });
}

async function sendWebResponse(webRes: Response, res: express.Response): Promise<void> {
  res.status(webRes.status);
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.send(buf);
}

function resolveSqliteSession(
  req: express.Request,
  db: DatabaseSync
): {
  user: AuthUser | null;
  credentialSource: 'bearer' | 'cookie' | null;
  tokenHash: string | null;
  rawToken: string | null;
  webReq: Request;
} {
  const webReq = toWebRequest(req);
  const { token, source } = extractAuthCredentials(webReq);
  if (!token) {
    return { user: null, credentialSource: null, tokenHash: null, rawToken: null, webReq };
  }
  const tokenHash = hashSessionToken(token);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `
      SELECT u.id, u.email, u.display_name, u.auth_provider
      FROM sessions s
      INNER JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
      LIMIT 1
    `
    )
    .get(tokenHash, nowIso) as Record<string, unknown> | undefined;

  if (!row) {
    return { user: null, credentialSource: source, tokenHash, rawToken: token, webReq };
  }
  return {
    user: mapUserRow(row),
    credentialSource: source,
    tokenHash,
    rawToken: token,
    webReq,
  };
}

function createSqliteSession(db: DatabaseSync, userId: string): string {
  const sessionToken = generateSessionToken();
  const tokenHash = hashSessionToken(sessionToken);
  const expiresAt = getSessionExpiryIso();
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), userId, tokenHash, expiresAt, nowIso);
  return sessionToken;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const useNetlifyDatabase = Boolean(process.env.NETLIFY_DB_URL);
  const useNetlifyBlobs = Boolean(process.env.NETLIFY_BLOBS_CONTEXT);

  if (useNetlifyDatabase) {
    const [
      { default: authHandler },
      { default: tasksHandler },
      { default: settingsHandler },
      { default: remindersHandler },
      { default: googleCalendarHandler },
    ] = await Promise.all([
      import('./netlify/functions/auth.mts'),
      import('./netlify/functions/tasks.mts'),
      import('./netlify/functions/settings.mts'),
      import('./netlify/functions/reminders.mts'),
      import('./netlify/functions/google-calendar.mts'),
    ]);

    app.all(
      ['/api/auth', '/api/auth/:action'],
      express.raw({ type: '*/*', limit: '1mb' }),
      async (req, res) => {
        const webRes = await authHandler(toWebRequest(req));
        await sendWebResponse(webRes, res);
      }
    );

    app.all(
      ['/api/tasks', '/api/tasks/:id'],
      express.raw({ type: '*/*', limit: '6mb' }),
      async (req, res) => {
        const webRes = await tasksHandler(toWebRequest(req));
        await sendWebResponse(webRes, res);
      }
    );

    app.all(
      ['/api/settings', '/api/settings/:action'],
      express.raw({ type: '*/*', limit: '256kb' }),
      async (req, res) => {
        const webRes = await settingsHandler(toWebRequest(req));
        await sendWebResponse(webRes, res);
      }
    );

    app.all(
      ['/api/reminders/state', '/api/reminders/action'],
      express.raw({ type: '*/*', limit: '256kb' }),
      async (req, res) => {
        const webRes = await remindersHandler(toWebRequest(req));
        await sendWebResponse(webRes, res);
      }
    );

    app.all(
      [
        '/api/calendar/google/connect',
        '/api/calendar/google/callback',
        '/api/calendar/google/callback/',
        '/api/calendar/google/status',
        '/api/calendar/google/sync',
        '/api/calendar/google/disconnect',
      ],
      express.raw({ type: '*/*', limit: '256kb' }),
      async (req, res) => {
        const webRes = await googleCalendarHandler(toWebRequest(req));
        await sendWebResponse(webRes, res);
      }
    );
  }

  if (useNetlifyBlobs) {
    const { default: photosHandler } = await import('./netlify/functions/photos.mts');
    app.all(
      ['/api/photos', '/api/photos/:key'],
      express.raw({ type: '*/*', limit: '6mb' }),
      async (req, res) => {
        const webRes = await photosHandler(toWebRequest(req));
        await sendWebResponse(webRes, res);
      }
    );
  }

  if (!useNetlifyDatabase || !useNetlifyBlobs) {
    const db = useNetlifyDatabase ? null : initLocalSqlite();
    if (useNetlifyDatabase) {
      fs.mkdirSync(BLOBS_DIR, { recursive: true });
    }

    if (db) {
      app.get('/api/auth/me', (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, rawToken } = resolveSqliteSession(req, db);
        if (!user) {
          res.json({ user: null });
          return;
        }
        res.json({ user, sessionToken: rawToken || undefined });
      });

      const handleFirebaseExchange = async (req: express.Request, res: express.Response) => {
        res.setHeader('Cache-Control', 'no-store');
        const body = req.body as Record<string, unknown> | null;
        const idToken = body && typeof body.idToken === 'string' ? body.idToken.trim() : '';
        if (!idToken) {
          res.status(400).json({ error: 'Missing Firebase sign-in token.' });
          return;
        }

        let identity;
        try {
          identity = await verifyFirebaseIdToken(idToken);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Sign-in verification failed.';
          res.status(401).json({ error: message });
          return;
        }

        let row = db
          .prepare(
            `SELECT id, email, display_name, auth_provider FROM users WHERE google_sub = ? OR id = ? LIMIT 1`
          )
          .get(identity.sub, identity.sub) as Record<string, unknown> | undefined;

        if (!row) {
          const emailExisting = db
            .prepare(`SELECT id, google_sub FROM users WHERE email = ? LIMIT 1`)
            .get(identity.email) as Record<string, unknown> | undefined;
          if (emailExisting) {
            if (
              !identity.emailVerified &&
              emailExisting.google_sub &&
              emailExisting.google_sub !== identity.sub
            ) {
              res.status(409).json({
                error:
                  'An account with this email already exists. Please sign in with Google or verify your email.',
              });
              return;
            }
            const nowIso = new Date().toISOString();
            db.prepare(
              `UPDATE users
               SET google_sub = ?,
                   display_name = CASE WHEN display_name = '' THEN ? ELSE display_name END,
                   updated_at = ?
               WHERE id = ?`
            ).run(identity.sub, identity.name, nowIso, String(emailExisting.id));
            row = db
              .prepare(`SELECT id, email, display_name, auth_provider FROM users WHERE id = ?`)
              .get(String(emailExisting.id)) as Record<string, unknown>;
          } else {
            const nowIso = new Date().toISOString();
            db.prepare(
              `INSERT INTO users (id, email, display_name, password_hash, google_sub, auth_provider, created_at, updated_at)
               VALUES (?, ?, ?, NULL, ?, ?, ?, ?)`
            ).run(
              identity.sub,
              identity.email,
              identity.name,
              identity.sub,
              identity.provider,
              nowIso,
              nowIso
            );
            row = db
              .prepare(`SELECT id, email, display_name, auth_provider FROM users WHERE id = ?`)
              .get(identity.sub) as Record<string, unknown>;
          }
        }

        const user = mapUserRow(row);
        const sessionToken = createSqliteSession(db, user.id);
        res.setHeader('Set-Cookie', buildSessionSetCookieHeader(sessionToken, toWebRequest(req)));
        res.json({ user, sessionToken });
      };

      app.post('/api/auth/google', express.json({ limit: '256kb' }), handleFirebaseExchange);
      app.post('/api/auth/firebase', express.json({ limit: '256kb' }), handleFirebaseExchange);

      app.post('/api/auth/logout', (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { credentialSource, tokenHash, webReq } = resolveSqliteSession(req, db);
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }
        if (tokenHash) {
          db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
        }
        res.setHeader('Set-Cookie', buildClearSessionCookieHeader(webReq));
        res.json({ signedOut: true });
      });

      app.get('/api/settings', (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to access your settings.' });
          return;
        }
        let row = db
          .prepare(`SELECT * FROM user_settings WHERE user_id = ? LIMIT 1`)
          .get(user.id) as Record<string, unknown> | undefined;
        if (!row) {
          const defaults = normalizeUserSettings(undefined);
          const nowIso = new Date().toISOString();
          db.prepare(
            `INSERT INTO user_settings (user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            user.id,
            defaults.themeMode,
            defaults.themePalette,
            defaults.darkMode ? 1 : 0,
            defaults.soundEnabled ? 1 : 0,
            defaults.sortBy,
            JSON.stringify(defaults.preferences),
            nowIso
          );
          row = db
            .prepare(`SELECT * FROM user_settings WHERE user_id = ? LIMIT 1`)
            .get(user.id) as Record<string, unknown> | undefined;
        }
        res.json({ settings: mapSettingsRow(row) });
      });

      const handleUpdateSettings = (req: express.Request, res: express.Response) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, credentialSource, webReq } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to update your settings.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }
        const body = req.body as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          res.status(400).json({ error: 'Invalid JSON request body.' });
          return;
        }
        const existingRow = db
          .prepare(`SELECT * FROM user_settings WHERE user_id = ? LIMIT 1`)
          .get(user.id) as Record<string, unknown> | undefined;
        const existing = mapSettingsRow(existingRow);

        const merged = normalizeUserSettings({
          themeMode: 'themeMode' in body ? body.themeMode : existing.themeMode,
          themePalette: 'themePalette' in body ? body.themePalette : existing.themePalette,
          darkMode: 'darkMode' in body ? body.darkMode : existing.darkMode,
          soundEnabled: 'soundEnabled' in body ? body.soundEnabled : existing.soundEnabled,
          sortBy: 'sortBy' in body ? body.sortBy : existing.sortBy,
          preferences:
            body.preferences && typeof body.preferences === 'object'
              ? {
                  ...existing.preferences,
                  ...(body.preferences as Record<string, unknown>),
                  viewLayouts:
                    (body.preferences as Record<string, unknown>).viewLayouts &&
                    typeof (body.preferences as Record<string, unknown>).viewLayouts === 'object' &&
                    !Array.isArray((body.preferences as Record<string, unknown>).viewLayouts)
                      ? {
                          ...existing.preferences.viewLayouts,
                          ...((body.preferences as Record<string, unknown>).viewLayouts as Record<
                            string,
                            unknown
                          >),
                        }
                      : existing.preferences.viewLayouts,
                  notificationMatrix:
                    (body.preferences as Record<string, unknown>).notificationMatrix &&
                    typeof (body.preferences as Record<string, unknown>).notificationMatrix === 'object'
                      ? {
                          ...existing.preferences.notificationMatrix,
                          ...((body.preferences as Record<string, unknown>)
                            .notificationMatrix as Record<string, unknown>),
                        }
                      : existing.preferences.notificationMatrix,
                }
              : existing.preferences,
        });

        const nowIso = new Date().toISOString();
        db.prepare(
          `INSERT INTO user_settings (user_id, theme_mode, theme_palette, dark_mode, sound_enabled, sort_by, preferences, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id) DO UPDATE SET
             theme_mode = excluded.theme_mode,
             theme_palette = excluded.theme_palette,
             dark_mode = excluded.dark_mode,
             sound_enabled = excluded.sound_enabled,
             sort_by = excluded.sort_by,
             preferences = excluded.preferences,
             updated_at = excluded.updated_at`
        ).run(
          user.id,
          merged.themeMode,
          merged.themePalette,
          merged.darkMode ? 1 : 0,
          merged.soundEnabled ? 1 : 0,
          merged.sortBy,
          JSON.stringify(merged.preferences),
          nowIso
        );

        const savedRow = db
          .prepare(`SELECT * FROM user_settings WHERE user_id = ? LIMIT 1`)
          .get(user.id) as Record<string, unknown> | undefined;
        res.json({ settings: mapSettingsRow(savedRow) });
      };

      app.put('/api/settings', express.json({ limit: '128kb' }), handleUpdateSettings);
      app.patch('/api/settings', express.json({ limit: '128kb' }), handleUpdateSettings);

      app.get('/api/reminders/state', (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to load reminder states.' });
          return;
        }
        const rows = db
          .prepare(
            `SELECT id, reminder_key, task_id, action, snoozed_until_ms, updated_at
             FROM reminder_states
             WHERE user_id = ?
             ORDER BY updated_at DESC
             LIMIT 250`
          )
          .all(user.id) as Array<Record<string, unknown>>;

        const states: SharedReminderState[] = rows.map((row) => ({
          id: String(row.id),
          reminderKey: String(row.reminder_key ?? ''),
          taskId: String(row.task_id ?? ''),
          action:
            row.action === 'dismissed' || row.action === 'snoozed'
              ? (row.action as SharedReminderAction)
              : 'active',
          snoozedUntilMs:
            typeof row.snoozed_until_ms === 'number' ? row.snoozed_until_ms : null,
          updatedAt: String(row.updated_at ?? new Date().toISOString()),
        }));
        res.json({ states });
      });

      app.post('/api/reminders/action', express.json({ limit: '64kb' }), (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, credentialSource, webReq } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to update reminder states.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }
        const body = req.body as Record<string, unknown> | null;
        const reminderKey =
          body && typeof body.reminderKey === 'string' ? body.reminderKey.trim() : '';
        const taskId = body && typeof body.taskId === 'string' ? body.taskId.trim() : '';
        const rawAction = body && typeof body.action === 'string' ? body.action.trim() : '';
        if (!reminderKey || !taskId || !['active', 'dismissed', 'snoozed'].includes(rawAction)) {
          res.status(400).json({ error: 'Invalid reminder action payload.' });
          return;
        }
        const action = rawAction as SharedReminderAction;
        const snoozedUntilMs =
          action === 'snoozed' &&
          typeof body?.snoozedUntilMs === 'number' &&
          Number.isFinite(body.snoozedUntilMs)
            ? Math.round(body.snoozedUntilMs)
            : null;
        const id = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        db.prepare(
          `INSERT INTO reminder_states (id, user_id, reminder_key, task_id, action, snoozed_until_ms, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, reminder_key) DO UPDATE SET
             task_id = excluded.task_id,
             action = excluded.action,
             snoozed_until_ms = excluded.snoozed_until_ms,
             updated_at = excluded.updated_at`
        ).run(id, user.id, reminderKey, taskId, action, snoozedUntilMs, nowIso);
        res.json({
          state: {
            id,
            reminderKey,
            taskId,
            action,
            snoozedUntilMs,
            updatedAt: nowIso,
          } satisfies SharedReminderState,
        });
      });

      const getSqliteSidebarCounts = (userId: string, clientDate: string): SidebarCounts => {
        const row = db
          .prepare(
            `SELECT
              SUM(CASE WHEN status <> 'done' THEN 1 ELSE 0 END) AS inbox_count,
              SUM(CASE WHEN status <> 'done' AND category = 'Inbox' THEN 1 ELSE 0 END) AS inbox_project_count,
              SUM(CASE WHEN status <> 'done' AND due_date = ? THEN 1 ELSE 0 END) AS today_count,
              SUM(CASE WHEN status = 'done' AND due_date = ? THEN 1 ELSE 0 END) AS today_done_count,
              SUM(CASE WHEN due_date = ? THEN 1 ELSE 0 END) AS today_total_count,
              SUM(CASE WHEN status <> 'done' AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END) AS overdue_count,
              SUM(CASE WHEN status <> 'done' AND due_date IS NOT NULL AND due_date > ? THEN 1 ELSE 0 END) AS upcoming_count,
              SUM(CASE WHEN status <> 'done' AND category = 'Getting Started' THEN 1 ELSE 0 END) AS getting_started_count,
              SUM(CASE WHEN status <> 'done' AND category = 'Work' THEN 1 ELSE 0 END) AS work_count,
              SUM(CASE WHEN status <> 'done' AND category = 'School' THEN 1 ELSE 0 END) AS school_count,
              SUM(CASE WHEN status <> 'done' AND category = 'Personal' THEN 1 ELSE 0 END) AS personal_count,
              SUM(CASE WHEN status <> 'done' AND category = 'Errand' THEN 1 ELSE 0 END) AS errand_count
            FROM tasks
            WHERE user_id = ?`
          )
          .get(clientDate, clientDate, clientDate, clientDate, clientDate, userId) as
          | {
              inbox_count?: number;
              inbox_project_count?: number;
              today_count?: number;
              today_done_count?: number;
              today_total_count?: number;
              overdue_count?: number;
              upcoming_count?: number;
              getting_started_count?: number;
              work_count?: number;
              school_count?: number;
              personal_count?: number;
              errand_count?: number;
            }
          | undefined;
        return {
          inboxCount: Number(row?.inbox_count ?? 0),
          todayCount: Number(row?.today_count ?? 0),
          todayDoneCount: Number(row?.today_done_count ?? 0),
          todayTotalCount: Number(row?.today_total_count ?? 0),
          overdueCount: Number(row?.overdue_count ?? 0),
          upcomingCount: Number(row?.upcoming_count ?? 0),
          projectCounts: {
            Inbox: Number(row?.inbox_project_count ?? 0),
            'Getting Started': Number(row?.getting_started_count ?? 0),
            Work: Number(row?.work_count ?? 0),
            School: Number(row?.school_count ?? 0),
            Personal: Number(row?.personal_count ?? 0),
            Errand: Number(row?.errand_count ?? 0),
          },
        };
      };

      app.get('/api/tasks', (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, webReq } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to access your tasks.' });
          return;
        }

        const reqUrl = new URL(webReq.url);
        const query = parseTaskQueryParams(reqUrl.searchParams);
        const counts = getSqliteSidebarCounts(user.id, query.clientDate);

        if (query.view === 'today') {
          const rows = db
            .prepare(
              `
              SELECT * FROM tasks
              WHERE user_id = ?
                AND status <> 'done'
                AND (
                  due_date = ?
                  OR due_date < ?
                )
              ORDER BY
                COALESCE(due_date, '9999-12-31') ASC,
                CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_time, '') ASC,
                created_at ASC
            `
            )
            .all(user.id, query.clientDate, query.clientDate) as Array<Record<string, unknown>>;
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount: tasks.length,
            page: 1,
            pageSize: tasks.length,
            hasMore: false,
            counts,
          });
          return;
        }

        if (query.view === 'myDay') {
          const rows = db
            .prepare(
              `
              SELECT * FROM tasks
              WHERE user_id = ? AND status <> 'done' AND due_date = ?
              ORDER BY
                CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_time, '') ASC,
                created_at ASC
            `
            )
            .all(user.id, query.clientDate) as Array<Record<string, unknown>>;
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount: tasks.length,
            page: 1,
            pageSize: tasks.length,
            hasMore: false,
            counts,
          });
          return;
        }

        if (query.view === 'upcoming') {
          const rows = db
            .prepare(
              `
              SELECT * FROM tasks
              WHERE user_id = ?
                AND status <> 'done'
                AND due_date IS NOT NULL
                AND due_date > ?
              ORDER BY
                due_date ASC,
                CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_time, '') ASC,
                created_at ASC
            `
            )
            .all(user.id, query.clientDate) as Array<Record<string, unknown>>;
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount: tasks.length,
            page: 1,
            pageSize: tasks.length,
            hasMore: false,
            counts,
          });
          return;
        }

        if (query.view === 'calendar') {
          const rows =
            query.startDate && query.endDate
              ? (db
                  .prepare(
                    `
                    SELECT * FROM tasks
                    WHERE user_id = ? AND status <> 'done' AND due_date >= ? AND due_date <= ?
                    ORDER BY
                      due_date ASC,
                      CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                      COALESCE(due_time, '') ASC,
                      created_at ASC
                  `
                  )
                  .all(user.id, query.startDate, query.endDate) as Array<Record<string, unknown>>)
              : (db
                  .prepare(
                    `
                    SELECT * FROM tasks
                    WHERE user_id = ? AND status <> 'done' AND due_date IS NOT NULL
                    ORDER BY
                      due_date ASC,
                      CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                      COALESCE(due_time, '') ASC,
                      created_at ASC
                  `
                  )
                  .all(user.id) as Array<Record<string, unknown>>);
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount: tasks.length,
            page: 1,
            pageSize: tasks.length,
            hasMore: false,
            counts,
          });
          return;
        }

        if (query.view === 'board') {
          const rows = db
            .prepare(
              `
              SELECT * FROM tasks
              WHERE user_id = ? AND status <> 'done'
              ORDER BY CASE status WHEN 'todo' THEN 0 ELSE 1 END ASC,
                       CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                       COALESCE(due_date, '9999-12-31') ASC,
                       CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                       COALESCE(due_time, '') ASC,
                       created_at ASC
            `
            )
            .all(user.id) as Array<Record<string, unknown>>;
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount: tasks.length,
            page: 1,
            pageSize: tasks.length,
            hasMore: false,
            counts,
          });
          return;
        }

        if (query.view === 'completed') {
          const whereClauses: string[] = ['user_id = ?', "status = 'done'"];
          const whereParams: Array<string | number> = [user.id];
          if (query.category) {
            whereClauses.push('category = ?');
            whereParams.push(query.category);
          }
          if (query.priority) {
            whereClauses.push('priority = ?');
            whereParams.push(query.priority);
          }
          const whereSql = whereClauses.join(' AND ');
          const countRow = db
            .prepare(`SELECT COUNT(*) AS total FROM tasks WHERE ${whereSql}`)
            .get(...whereParams) as { total?: number } | undefined;
          const totalCount = Number(countRow?.total ?? 0);
          const offset = (query.page - 1) * query.pageSize;
          const rows = db
            .prepare(
              `SELECT * FROM tasks WHERE ${whereSql} ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?`
            )
            .all(...whereParams, query.pageSize, offset) as Array<Record<string, unknown>>;
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount,
            page: query.page,
            pageSize: query.pageSize,
            hasMore: offset + tasks.length < totalCount,
            counts,
          });
          return;
        }

        const isInboxView = query.view === 'inbox';
        const effectiveCategory = isInboxView ? null : query.category;
        const whereClauses: string[] = ['user_id = ?'];
        const whereParams: Array<string | number> = [user.id];

        if (effectiveCategory) {
          whereClauses.push('category = ?');
          whereParams.push(effectiveCategory);
        }
        if (query.priority) {
          whereClauses.push('priority = ?');
          whereParams.push(query.priority);
        }
        if (query.doneFilter === 'done') {
          whereClauses.push("status = 'done'");
        } else if (query.doneFilter === 'not_done') {
          whereClauses.push("status <> 'done'");
        }
        if (query.searchPattern) {
          whereClauses.push(
            `(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(notes) LIKE ? ESCAPE '\\' OR LOWER(category) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(label, '')) LIKE ? ESCAPE '\\' OR LOWER(priority) LIKE ? ESCAPE '\\' OR LOWER(subtasks) LIKE ? ESCAPE '\\')`
          );
          whereParams.push(
            query.searchPattern,
            query.searchPattern,
            query.searchPattern,
            query.searchPattern,
            query.searchPattern,
            query.searchPattern
          );
        }

        const whereSql = whereClauses.join(' AND ');
        const orderBySql =
          query.sortBy === 'priority'
            ? `CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
               CASE priority WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 WHEN 'Low' THEN 2 ELSE 3 END ASC,
               CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
               COALESCE(due_date, '9999-12-31') ASC,
               CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
               COALESCE(due_time, '') ASC,
               created_at ASC`
            : `CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
               CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
               COALESCE(due_date, '9999-12-31') ASC,
               CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
               COALESCE(due_time, '') ASC,
               created_at ASC`;

        if (isInboxView) {
          const rows = db
            .prepare(`SELECT * FROM tasks WHERE ${whereSql} ORDER BY ${orderBySql}`)
            .all(...whereParams) as Array<Record<string, unknown>>;
          const tasks = rows.map(mapSqliteRow);
          res.json({
            tasks,
            totalCount: tasks.length,
            page: 1,
            pageSize: tasks.length,
            hasMore: false,
            counts,
          });
          return;
        }

        const countRow = db
          .prepare(`SELECT COUNT(*) AS total FROM tasks WHERE ${whereSql}`)
          .get(...whereParams) as { total?: number } | undefined;
        const totalCount = Number(countRow?.total ?? 0);

        const offset = (query.page - 1) * query.pageSize;
        const rows = db
          .prepare(
            `SELECT * FROM tasks WHERE ${whereSql} ORDER BY ${orderBySql} LIMIT ? OFFSET ?`
          )
          .all(...whereParams, query.pageSize, offset) as Array<Record<string, unknown>>;

        const tasks = rows.map(mapSqliteRow);
        res.json({
          tasks,
          totalCount,
          page: query.page,
          pageSize: query.pageSize,
          hasMore: offset + tasks.length < totalCount,
          counts,
        });
      });

      const sqliteCalendarStore = createSqliteCalendarStoreAdapter(db);

      const resolveSqliteCalendarUser = async (req: express.Request) => {
        const session = resolveSqliteSession(req, db);
        if (session.user) return session;
        const { token, source } = extractAuthCredentials(session.webReq);
        if (source === 'bearer' && token && token.split('.').length === 3) {
          try {
            const identity = await verifyFirebaseIdToken(token);
            const row = db
              .prepare(`SELECT id, email, display_name, auth_provider FROM users WHERE id = ? OR google_sub = ? LIMIT 1`)
              .get(identity.sub, identity.sub) as Record<string, unknown> | undefined;
            if (row) {
              return { ...session, user: mapUserRow(row), credentialSource: 'bearer' as const };
            }
            return {
              ...session,
              user: {
                id: identity.sub,
                email: identity.email,
                displayName: identity.name,
                authProvider: identity.provider,
              },
              credentialSource: 'bearer' as const,
            };
          } catch {
            return session;
          }
        }
        return session;
      };

      app.get(
        ['/api/calendar/google/callback', '/api/calendar/google/callback/'],
        async (req, res) => {
          const webReq = toWebRequest(req);
          const outcome = await completeGoogleCalendarCallback(sqliteCalendarStore, webReq);
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Set-Cookie', buildClearGcalStateNonceCookieHeader(webReq));
          res
            .status(outcome.status)
            .type('text/html')
            .send(renderGoogleOAuthCallbackHtml(outcome.success, outcome.message));
        }
      );

      app.get('/api/calendar/google/status', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user } = await resolveSqliteCalendarUser(req);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to access Google Calendar.' });
          return;
        }
        const status = await getGoogleCalendarPublicStatus(sqliteCalendarStore, user.id);
        res.json(status);
      });

      app.get('/api/calendar/google/connect', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, webReq } = await resolveSqliteCalendarUser(req);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to connect Google Calendar.' });
          return;
        }
        const wantsJson =
          req.query.mode === 'json' ||
          (req.headers.accept || '').includes('application/json');
        try {
          const started = await startGoogleCalendarConnect(sqliteCalendarStore, user.id, webReq);
          res.setHeader('Set-Cookie', buildGcalStateNonceSetCookieHeader(started.nonce, webReq));
          if (wantsJson) {
            res.json({ url: started.url, redirectUri: started.redirectUri });
          } else {
            res.redirect(302, started.url);
          }
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Google Calendar OAuth is not configured.';
          res.status(400).json({ error: message });
        }
      });

      app.post('/api/calendar/google/sync', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, credentialSource, webReq } = await resolveSqliteCalendarUser(req);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to sync Google Calendar.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }
        try {
          const result = await syncGoogleCalendarForUser(sqliteCalendarStore, user.id);
          res.json(result);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Google Calendar sync failed.';
          const status = await getGoogleCalendarPublicStatus(sqliteCalendarStore, user.id);
          res.status(400).json({ error: message, status });
        }
      });

      app.post('/api/calendar/google/disconnect', async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const { user, credentialSource, webReq } = await resolveSqliteCalendarUser(req);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to disconnect Google Calendar.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }
        const status = await disconnectGoogleCalendarForUser(sqliteCalendarStore, user.id);
        res.json(status);
      });

      app.post('/api/tasks', express.json({ limit: '1mb' }), async (req, res) => {
        const { user, credentialSource, webReq } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to create tasks.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }

        const body = req.body as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          res.status(400).json({ error: 'Invalid JSON request body.' });
          return;
        }

        const title = typeof body.title === 'string' ? body.title.trim() : '';
        if (!title) {
          res.status(400).json({ error: 'Task title is required.' });
          return;
        }

        const id = crypto.randomUUID();
        const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 4000) : '';
        const dueDate = sanitizeDate(body.dueDate);
        const dueTime = sanitizeTime(body.dueTime);
        const reminderTime = sanitizeTime(body.reminderTime);
        const repeat: RepeatRule = VALID_REPEATS.has(body.repeat as RepeatRule)
          ? (body.repeat as RepeatRule)
          : 'none';
        const isFocus = body.isFocus ? 1 : 0;
        const priority: Priority = VALID_PRIORITIES.has(body.priority as Priority)
          ? (body.priority as Priority)
          : 'None';
        const category: Category = VALID_CATEGORIES.has(body.category as Category)
          ? (body.category as Category)
          : 'Inbox';
        const label = sanitizeLabel(body.label);
        const durationMinutes = sanitizeDuration(body.durationMinutes);
        const status: TaskStatus = VALID_STATUSES.has(body.status as TaskStatus)
          ? (body.status as TaskStatus)
          : 'todo';
        const subtasks = sanitizeSubtasks(body.subtasks);
        const photoKey = sanitizePhotoKey(body.photoKey);
        if (photoKey) {
          const ownedPhoto = db
            .prepare(`SELECT key FROM photos WHERE key = ? AND user_id = ? LIMIT 1`)
            .get(photoKey, user.id);
          if (!ownedPhoto) {
            res.status(403).json({ error: 'Photo attachment could not be verified.' });
            return;
          }
        }
        const photoMime =
          photoKey && typeof body.photoMime === 'string' ? body.photoMime.slice(0, 100) : null;
        const photoUrl = photoKey ? `/api/photos/${encodeURIComponent(photoKey)}` : null;
        const nowIso = new Date().toISOString();

        db.prepare(
          `INSERT INTO tasks (
            id, user_id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          user.id,
          title.slice(0, 300),
          notes,
          dueDate,
          dueTime,
          reminderTime,
          repeat,
          isFocus,
          priority,
          category,
          label,
          durationMinutes,
          status,
          JSON.stringify(subtasks),
          photoKey,
          photoMime,
          photoUrl,
          nowIso,
          nowIso
        );

        const created = db
          .prepare(`SELECT * FROM tasks WHERE id = ? AND user_id = ?`)
          .get(id, user.id) as Record<string, unknown>;
        const createdTask = mapSqliteRow(created);
        await pushTaskUpsertToGoogleCalendar(sqliteCalendarStore, user.id, createdTask);
        const clientDate =
          typeof req.query.clientDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.clientDate)
            ? req.query.clientDate
            : new Date().toISOString().slice(0, 10);
        res.status(201).json({
          task: createdTask,
          counts: getSqliteSidebarCounts(user.id, clientDate),
        });
      });

      const handleUpdateTask = async (req: express.Request, res: express.Response) => {
        const { user, credentialSource, webReq } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to update tasks.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }

        const taskId = req.params.id;
        const clientDate = typeof req.query.clientDate === 'string' ? req.query.clientDate : null;
        const existingRow = db
          .prepare(`SELECT * FROM tasks WHERE id = ? AND user_id = ?`)
          .get(taskId, user.id) as Record<string, unknown> | undefined;
        if (!existingRow) {
          res.status(404).json({ error: 'Task not found.' });
          return;
        }

        const existing = mapSqliteRow(existingRow);
        const body = req.body as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          res.status(400).json({ error: 'Invalid JSON request body.' });
          return;
        }

        const nextTitle =
          'title' in body
            ? typeof body.title === 'string'
              ? body.title.trim()
              : ''
            : existing.title;
        if (!nextTitle) {
          res.status(400).json({ error: 'Task title cannot be empty.' });
          return;
        }

        const nextNotes =
          'notes' in body
            ? typeof body.notes === 'string'
              ? body.notes.trim().slice(0, 4000)
              : ''
            : existing.notes;
        const nextDueDate = 'dueDate' in body ? sanitizeDate(body.dueDate) : existing.dueDate;
        const nextDueTime = 'dueTime' in body ? sanitizeTime(body.dueTime) : existing.dueTime;
        const nextReminderTime =
          'reminderTime' in body ? sanitizeTime(body.reminderTime) : existing.reminderTime;
        const nextRepeat: RepeatRule =
          'repeat' in body && VALID_REPEATS.has(body.repeat as RepeatRule)
            ? (body.repeat as RepeatRule)
            : existing.repeat;
        const nextIsFocus = 'isFocus' in body ? Boolean(body.isFocus) : existing.isFocus;
        const nextPriority: Priority =
          'priority' in body && VALID_PRIORITIES.has(body.priority as Priority)
            ? (body.priority as Priority)
            : existing.priority;
        const nextCategory: Category =
          'category' in body && VALID_CATEGORIES.has(body.category as Category)
            ? (body.category as Category)
            : existing.category;
        const nextLabel = 'label' in body ? sanitizeLabel(body.label) : existing.label ?? null;
        const nextDuration =
          'durationMinutes' in body
            ? sanitizeDuration(body.durationMinutes)
            : existing.durationMinutes ?? null;
        const nextStatus: TaskStatus =
          'status' in body && VALID_STATUSES.has(body.status as TaskStatus)
            ? (body.status as TaskStatus)
            : existing.status;
        const nextSubtasks = 'subtasks' in body ? sanitizeSubtasks(body.subtasks) : existing.subtasks;
        const nextPhotoKey = 'photoKey' in body ? sanitizePhotoKey(body.photoKey) : existing.photoKey;
        if (nextPhotoKey && nextPhotoKey !== existing.photoKey) {
          const ownedPhoto = db
            .prepare(`SELECT key FROM photos WHERE key = ? AND user_id = ? LIMIT 1`)
            .get(nextPhotoKey, user.id);
          if (!ownedPhoto) {
            res.status(403).json({ error: 'Photo attachment could not be verified.' });
            return;
          }
        }
        const nextPhotoMime =
          'photoKey' in body
            ? nextPhotoKey && typeof body.photoMime === 'string'
              ? body.photoMime.slice(0, 100)
              : null
            : existing.photoMime;
        const nextPhotoUrl =
          'photoKey' in body
            ? nextPhotoKey
              ? `/api/photos/${encodeURIComponent(nextPhotoKey)}`
              : null
            : existing.photoUrl;

        const shouldSpawnNext =
          existing.status !== 'done' &&
          nextStatus === 'done' &&
          nextRepeat !== 'none' &&
          !existing.recurrenceSpawned;
        const nextRecurrenceSpawned =
          'recurrenceSpawned' in body && typeof body.recurrenceSpawned === 'boolean'
            ? body.recurrenceSpawned
              ? 1
              : 0
            : existing.recurrenceSpawned || shouldSpawnNext
              ? 1
              : 0;
        const nowIso = new Date().toISOString();

        db.prepare(
          `UPDATE tasks
           SET title = ?, notes = ?, due_date = ?, due_time = ?, reminder_time = ?, repeat_rule = ?, is_focus = ?, recurrence_spawned = ?, priority = ?, category = ?, label = ?, duration_minutes = ?, status = ?, subtasks = ?, photo_key = ?, photo_mime = ?, photo_url = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(
          nextTitle.slice(0, 300),
          nextNotes,
          nextDueDate,
          nextDueTime,
          nextReminderTime,
          nextRepeat,
          nextIsFocus ? 1 : 0,
          nextRecurrenceSpawned,
          nextPriority,
          nextCategory,
          nextLabel,
          nextDuration,
          nextStatus,
          JSON.stringify(nextSubtasks),
          nextPhotoKey,
          nextPhotoMime,
          nextPhotoUrl,
          nowIso,
          taskId,
          user.id
        );

        let createdRecurringTask: Task | null = null;
        if (shouldSpawnNext) {
          const nextOccurId = crypto.randomUUID();
          const nextOccurDueDate = getNextRepeatDueDate(nextDueDate, nextRepeat, clientDate);
          const nextOccurSubtasks = resetSubtasksForNextOccurrence(nextSubtasks);
          db.prepare(
            `INSERT INTO tasks (
              id, user_id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'todo', ?, NULL, NULL, NULL, ?, ?)`
          ).run(
            nextOccurId,
            user.id,
            nextTitle.slice(0, 300),
            nextNotes,
            nextOccurDueDate,
            nextDueTime,
            nextReminderTime,
            nextRepeat,
            nextIsFocus ? 1 : 0,
            nextPriority,
            nextCategory,
            nextLabel,
            nextDuration,
            JSON.stringify(nextOccurSubtasks),
            nowIso,
            nowIso
          );
          const createdRow = db
            .prepare(`SELECT * FROM tasks WHERE id = ? AND user_id = ?`)
            .get(nextOccurId, user.id) as Record<string, unknown>;
          if (createdRow) {
            createdRecurringTask = mapSqliteRow(createdRow);
          }
        }

        const updated = db
          .prepare(`SELECT * FROM tasks WHERE id = ? AND user_id = ?`)
          .get(taskId, user.id) as Record<string, unknown>;
        const updatedTask = mapSqliteRow(updated);
        await pushTaskUpsertToGoogleCalendar(sqliteCalendarStore, user.id, updatedTask);
        if (createdRecurringTask) {
          await pushTaskUpsertToGoogleCalendar(sqliteCalendarStore, user.id, createdRecurringTask);
        }
        const countsDate =
          clientDate && /^\d{4}-\d{2}-\d{2}$/.test(clientDate)
            ? clientDate
            : new Date().toISOString().slice(0, 10);
        res.json({
          task: updatedTask,
          createdRecurringTask,
          counts: getSqliteSidebarCounts(user.id, countsDate),
        });
      };

      app.patch('/api/tasks/:id', express.json({ limit: '1mb' }), handleUpdateTask);
      app.put('/api/tasks/:id', express.json({ limit: '1mb' }), handleUpdateTask);

      app.delete('/api/tasks/:id', async (req, res) => {
        const { user, credentialSource, webReq } = resolveSqliteSession(req, db);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to delete tasks.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }

        const taskId = req.params.id;
        const existingRow = db
          .prepare(`SELECT photo_key FROM tasks WHERE id = ? AND user_id = ?`)
          .get(taskId, user.id) as { photo_key?: string | null } | undefined;
        if (!existingRow) {
          res.status(404).json({ error: 'Task not found.' });
          return;
        }

        await pushTaskDeleteToGoogleCalendar(sqliteCalendarStore, user.id, taskId);
        db.prepare(`DELETE FROM tasks WHERE id = ? AND user_id = ?`).run(taskId, user.id);
        db.prepare(`DELETE FROM reminder_states WHERE task_id = ? AND user_id = ?`).run(
          taskId,
          user.id
        );
        if (existingRow.photo_key) {
          db.prepare(`DELETE FROM photos WHERE key = ? AND user_id = ?`).run(
            existingRow.photo_key,
            user.id
          );
          for (const candidate of [
            existingRow.photo_key,
            `${existingRow.photo_key}.meta.json`,
            `thumb-${existingRow.photo_key}`,
            `thumb-${existingRow.photo_key}.meta.json`,
          ]) {
            const p = resolveSafeBlobPath(candidate);
            if (p && fs.existsSync(p)) fs.unlinkSync(p);
          }
        }
        const countsDate =
          typeof req.query.clientDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.clientDate)
            ? req.query.clientDate
            : new Date().toISOString().slice(0, 10);
        res.json({ deleted: taskId, counts: getSqliteSidebarCounts(user.id, countsDate) });
      });
    }

    if (!useNetlifyBlobs) {
      const resolvePhotoSession = async (req: express.Request) => {
        if (db) {
          return resolveSqliteSession(req, db);
        }
        const { ensureDatabaseReady, resolvePgSessionUser } = await import(
          './netlify/functions/lib/db.ts'
        );
        await ensureDatabaseReady();
        const webReq = toWebRequest(req);
        const pgSession = await resolvePgSessionUser(webReq);
        return { ...pgSession, webReq };
      };

      app.post('/api/photos', express.raw({ type: '*/*', limit: '6mb' }), async (req, res) => {
        try {
          const { user, credentialSource, webReq } = await resolvePhotoSession(req);
          if (!user) {
            res.status(401).json({ error: 'Please sign in to upload photos.' });
            return;
          }
          if (!isMutationCsrfSafe(webReq, credentialSource)) {
            res.status(403).json({ error: 'Invalid request origin.' });
            return;
          }

          const contentTypeHeader = webReq.headers.get('content-type') || '';
          let buffer: ArrayBuffer;
          let mimeType: string;
          let thumbBuffer: ArrayBuffer | null = null;
          let thumbMimeType: string | null = null;

          if (contentTypeHeader.includes('multipart/form-data')) {
            const formData = await webReq.formData();
            const fileEntry = formData.get('file');
            if (!(fileEntry instanceof File)) {
              res.status(400).json({ error: 'Please select an image file to upload.' });
              return;
            }
            let rawMime = fileEntry.type.toLowerCase();
            if (!rawMime || rawMime === 'application/octet-stream') {
              rawMime = inferMimeFromFilename(fileEntry.name || '');
            }
            mimeType = rawMime;
            if (!ALLOWED_MIME_TYPES[mimeType]) {
              res.status(400).json({ error: 'Only JPG, PNG, WebP, or GIF images are supported.' });
              return;
            }
            if (fileEntry.size === 0 || fileEntry.size > MAX_FILE_BYTES) {
              res.status(400).json({ error: 'Photo must be between 1 byte and 5 MB.' });
              return;
            }
            buffer = await fileEntry.arrayBuffer();

            const thumbEntry = formData.get('thumbnail');
            if (thumbEntry instanceof File && thumbEntry.size > 0 && thumbEntry.size <= MAX_THUMB_BYTES) {
              const candidateMime =
                thumbEntry.type.toLowerCase() || inferMimeFromFilename(thumbEntry.name || '');
              if (ALLOWED_MIME_TYPES[candidateMime]) {
                thumbBuffer = await thumbEntry.arrayBuffer();
                thumbMimeType = candidateMime;
              }
            }
          } else {
            mimeType = (webReq.headers.get('x-photo-mime') || contentTypeHeader)
              .split(';')[0]
              .trim()
              .toLowerCase();
            if (!ALLOWED_MIME_TYPES[mimeType]) {
              res.status(400).json({ error: 'Only JPG, PNG, WebP, or GIF images are supported.' });
              return;
            }
            buffer = await webReq.arrayBuffer();
            if (buffer.byteLength === 0 || buffer.byteLength > MAX_FILE_BYTES) {
              res.status(400).json({ error: 'Photo must be between 1 byte and 5 MB.' });
              return;
            }
          }

          const ext = ALLOWED_MIME_TYPES[mimeType];
          const photoKey = `photo-${crypto.randomUUID()}.${ext}`;
          const blobPath = resolveSafeBlobPath(photoKey);
          const metaPath = resolveSafeBlobPath(`${photoKey}.meta.json`);
          if (!blobPath || !metaPath) {
            res.status(400).json({ error: 'Invalid photo filename.' });
            return;
          }

          fs.writeFileSync(blobPath, Buffer.from(buffer));
          fs.writeFileSync(metaPath, JSON.stringify({ contentType: mimeType, userId: user.id }));

          if (thumbBuffer && thumbMimeType) {
            const thumbPath = resolveSafeBlobPath(`thumb-${photoKey}`);
            const thumbMetaPath = resolveSafeBlobPath(`thumb-${photoKey}.meta.json`);
            if (thumbPath && thumbMetaPath) {
              fs.writeFileSync(thumbPath, Buffer.from(thumbBuffer));
              fs.writeFileSync(
                thumbMetaPath,
                JSON.stringify({ contentType: thumbMimeType, userId: user.id })
              );
            }
          }

          if (db) {
            db.prepare(
              `INSERT INTO photos (key, user_id, mime_type, created_at) VALUES (?, ?, ?, ?)`
            ).run(photoKey, user.id, mimeType, new Date().toISOString());
          } else {
            const { getDb } = await import('./netlify/functions/lib/db.ts');
            const { sql } = getDb();
            await sql`INSERT INTO photos (key, user_id, mime_type) VALUES (${photoKey}, ${user.id}, ${mimeType})`;
          }

          res.status(201).json({
            photoKey,
            photoMime: mimeType,
            photoUrl: `/api/photos/${encodeURIComponent(photoKey)}`,
          });
        } catch (err) {
          console.error('Local photo upload error:', err);
          res.status(500).json({ error: 'Failed to store uploaded photo.' });
        }
      });

      app.get('/api/photos/:key', async (req, res) => {
        const { user } = await resolvePhotoSession(req);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to view photos.' });
          return;
        }

        const key = req.params.key;
        if (db) {
          const owned = db
            .prepare(`SELECT key FROM photos WHERE key = ? AND user_id = ? LIMIT 1`)
            .get(key, user.id);
          if (!owned) {
            res.status(404).json({ error: 'Photo not found.' });
            return;
          }
        } else {
          const { getDb } = await import('./netlify/functions/lib/db.ts');
          const { sql } = getDb();
          const owned = await sql`SELECT key FROM photos WHERE key = ${key} AND user_id = ${user.id} LIMIT 1`;
          if (owned.length === 0) {
            res.status(404).json({ error: 'Photo not found.' });
            return;
          }
        }

        const wantThumb = req.query.variant === 'thumb';
        const thumbKey = `thumb-${key}`;
        const thumbPath = wantThumb ? resolveSafeBlobPath(thumbKey) : null;
        const useThumb = Boolean(wantThumb && thumbPath && fs.existsSync(thumbPath));
        const targetKey = useThumb ? thumbKey : key;
        const blobPath = useThumb ? thumbPath : resolveSafeBlobPath(key);

        if (!blobPath || !fs.existsSync(blobPath)) {
          res.status(404).json({ error: 'Photo not found.' });
          return;
        }
        let contentType = 'image/jpeg';
        const metaPath = resolveSafeBlobPath(`${targetKey}.meta.json`);
        if (metaPath && fs.existsSync(metaPath)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
              contentType?: string;
              userId?: string;
            };
            if (parsed.userId && parsed.userId !== user.id) {
              res.status(404).json({ error: 'Photo not found.' });
              return;
            }
            if (parsed.contentType?.startsWith('image/')) {
              contentType = parsed.contentType;
            }
          } catch {
            // ignore
          }
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'no-store');
        res.send(fs.readFileSync(blobPath));
      });

      app.delete('/api/photos/:key', async (req, res) => {
        const { user, credentialSource, webReq } = await resolvePhotoSession(req);
        if (!user) {
          res.status(401).json({ error: 'Please sign in to delete photos.' });
          return;
        }
        if (!isMutationCsrfSafe(webReq, credentialSource)) {
          res.status(403).json({ error: 'Invalid request origin.' });
          return;
        }

        const key = req.params.key;
        const blobPath = resolveSafeBlobPath(key);
        if (!blobPath) {
          res.status(400).json({ error: 'Invalid photo key.' });
          return;
        }

        if (db) {
          const owned = db
            .prepare(`SELECT key FROM photos WHERE key = ? AND user_id = ? LIMIT 1`)
            .get(key, user.id);
          if (!owned) {
            res.status(404).json({ error: 'Photo not found.' });
            return;
          }
          db.prepare(`DELETE FROM photos WHERE key = ? AND user_id = ?`).run(key, user.id);
          db.prepare(
            `UPDATE tasks SET photo_key = NULL, photo_mime = NULL, photo_url = NULL, updated_at = ? WHERE photo_key = ? AND user_id = ?`
          ).run(new Date().toISOString(), key, user.id);
        } else {
          const { getDb } = await import('./netlify/functions/lib/db.ts');
          const { sql } = getDb();
          const owned = await sql`SELECT key FROM photos WHERE key = ${key} AND user_id = ${user.id} LIMIT 1`;
          if (owned.length === 0) {
            res.status(404).json({ error: 'Photo not found.' });
            return;
          }
          await sql`DELETE FROM photos WHERE key = ${key} AND user_id = ${user.id}`;
          await sql`
            UPDATE tasks
            SET photo_key = NULL, photo_mime = NULL, photo_url = NULL, updated_at = NOW()
            WHERE photo_key = ${key} AND user_id = ${user.id}
          `;
        }

        for (const candidate of [key, `${key}.meta.json`, `thumb-${key}`, `thumb-${key}.meta.json`]) {
          const p = resolveSafeBlobPath(candidate);
          if (p && fs.existsSync(p)) fs.unlinkSync(p);
        }

        res.json({ deleted: key });
      });
    }
  }

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Daily Work Planner server listening on http://localhost:${PORT}`);
  });
}

startServer();
