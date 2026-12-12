import { getDatabase, type DatabaseConnection } from '@netlify/database';
import type { AuthUser } from '../../../src/types/auth.ts';
import type { Category, Priority, SidebarCounts, Subtask, Task, TaskStatus } from '../../../src/types/task.ts';
import { normalizeUserSettings } from '../../../src/utils/syncErrors.ts';
import type { UserSettings } from '../../../src/utils/syncErrors.ts';
import {
  extractAuthCredentials,
  hashSessionToken,
  mapUserRow,
} from './auth.ts';

/**
 * Netlify Database (`@netlify/database`) is the ONLY source of truth for
 * users, sessions, user_settings, tasks, subtasks, reminder_states, and photos metadata.
 * Firebase Auth handles sign-in only (UID verified via ID token).
 */
const globalForDb = globalThis as unknown as {
  __dwpDb?: DatabaseConnection;
  __dwpSchemaPromise?: Promise<void>;
};

export function getDb(): DatabaseConnection {
  if (!globalForDb.__dwpDb) {
    globalForDb.__dwpDb = getDatabase();
  }
  return globalForDb.__dwpDb;
}

export async function ensureDatabaseReady(): Promise<void> {
  if (!globalForDb.__dwpSchemaPromise) {
    globalForDb.__dwpSchemaPromise = (async () => {
      const { sql } = getDb();

      // Fast readiness check so warm/migrated serverless invocations avoid running DDL every cold start
      try {
        const probe = await sql`
          SELECT
            to_regclass('public.users') AS has_users,
            to_regclass('public.sessions') AS has_sessions,
            to_regclass('public.user_settings') AS has_settings,
            to_regclass('public.photos') AS has_photos,
            to_regclass('public.tasks') AS has_tasks,
            to_regclass('public.reminder_states') AS has_reminders,
            to_regclass('public.google_calendar_connections') AS has_gcal_conn,
            to_regclass('public.google_oauth_pending_states') AS has_gcal_states,
            to_regclass('public.calendar_event_links') AS has_gcal_links,
            EXISTS (
              SELECT 1
              FROM information_schema.columns
              WHERE table_schema = 'public'
                AND table_name = 'tasks'
                AND column_name = 'label'
            ) AS has_label,
            EXISTS (
              SELECT 1
              FROM information_schema.columns
              WHERE table_schema = 'public'
                AND table_name = 'tasks'
                AND column_name = 'google_event_id'
            ) AS has_google_event_id
        `;
        const row = probe[0] as Record<string, unknown> | undefined;
        if (
          row &&
          row.has_users &&
          row.has_sessions &&
          row.has_settings &&
          row.has_photos &&
          row.has_tasks &&
          row.has_reminders &&
          row.has_gcal_conn &&
          row.has_gcal_states &&
          row.has_gcal_links &&
          row.has_label &&
          row.has_google_event_id
        ) {
          return;
        }
      } catch {
        // Fall through to idempotent initialization if probe fails
      }

      await sql`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL DEFAULT '',
          password_hash TEXT,
          google_sub TEXT UNIQUE,
          auth_provider TEXT NOT NULL DEFAULT 'email',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id)`;

      await sql`
        CREATE TABLE IF NOT EXISTS user_settings (
          user_id TEXT PRIMARY KEY,
          theme_mode TEXT NOT NULL DEFAULT 'light',
          theme_palette TEXT NOT NULL DEFAULT 'daily',
          dark_mode BOOLEAN NOT NULL DEFAULT FALSE,
          sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
          sort_by TEXT NOT NULL DEFAULT 'dueDate',
          preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS photos (
          key TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_photos_user_id ON photos (user_id)`;

      await sql`
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          title TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          due_date TEXT,
          due_time TEXT,
          priority TEXT NOT NULL DEFAULT 'None',
          category TEXT NOT NULL DEFAULT 'Inbox',
          label TEXT,
          duration_minutes INTEGER,
          status TEXT NOT NULL DEFAULT 'todo',
          subtasks JSONB NOT NULL DEFAULT '[]'::jsonb,
          photo_key TEXT,
          photo_mime TEXT,
          photo_url TEXT,
          reminder_time TEXT,
          repeat_rule TEXT NOT NULL DEFAULT 'none',
          is_focus BOOLEAN NOT NULL DEFAULT FALSE,
          recurrence_spawned BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS user_id TEXT`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS label TEXT`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS duration_minutes INTEGER`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS photo_url TEXT`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS reminder_time TEXT`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS repeat_rule TEXT NOT NULL DEFAULT 'none'`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_focus BOOLEAN NOT NULL DEFAULT FALSE`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence_spawned BOOLEAN NOT NULL DEFAULT FALSE`;
      await sql`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS google_event_id TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks (user_id)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tasks_user_due ON tasks (user_id, due_date, due_time)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks (user_id, status)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tasks_user_category ON tasks (user_id, category, status)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tasks_user_updated ON tasks (user_id, updated_at)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_tasks_user_google_event ON tasks (user_id, google_event_id)`;

      await sql`
        CREATE TABLE IF NOT EXISTS reminder_states (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          reminder_key TEXT NOT NULL,
          task_id TEXT NOT NULL,
          action TEXT NOT NULL DEFAULT 'active',
          snoozed_until_ms BIGINT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (user_id, reminder_key)
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_reminder_states_user ON reminder_states (user_id)`;

      await sql`
        CREATE TABLE IF NOT EXISTS google_calendar_connections (
          user_id TEXT PRIMARY KEY,
          provider TEXT NOT NULL DEFAULT 'google',
          connected_email TEXT NOT NULL DEFAULT '',
          calendar_id TEXT NOT NULL DEFAULT 'primary',
          encrypted_refresh_token TEXT NOT NULL,
          encrypted_access_token TEXT,
          token_expires_at TIMESTAMPTZ,
          scope TEXT NOT NULL DEFAULT '',
          last_synced_at TIMESTAMPTZ,
          last_sync_error TEXT,
          imported_count INTEGER NOT NULL DEFAULT 0,
          exported_count INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await sql`
        CREATE TABLE IF NOT EXISTS google_oauth_pending_states (
          state TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          nonce_hash TEXT NOT NULL,
          redirect_uri TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_gcal_pending_expires ON google_oauth_pending_states (expires_at)`;

      await sql`
        CREATE TABLE IF NOT EXISTS calendar_event_links (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          google_calendar_id TEXT NOT NULL DEFAULT 'primary',
          google_event_id TEXT NOT NULL,
          origin TEXT NOT NULL DEFAULT 'planner',
          etag TEXT,
          sync_hash TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (user_id, google_calendar_id, google_event_id),
          UNIQUE (user_id, task_id)
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_calendar_links_user ON calendar_event_links (user_id)`;
    })().catch((err) => {
      globalForDb.__dwpSchemaPromise = undefined;
      throw err;
    });
  }
  return globalForDb.__dwpSchemaPromise;
}

export async function getUserSidebarCounts(
  userId: string,
  clientDate: string
): Promise<SidebarCounts> {
  const { sql } = getDb();
  const rows = await sql`
    SELECT
      COUNT(*) FILTER (WHERE status <> 'done')::int AS inbox_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND category = 'Inbox')::int AS inbox_project_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND due_date = ${clientDate})::int AS today_count,
      COUNT(*) FILTER (WHERE status = 'done' AND due_date = ${clientDate})::int AS today_done_count,
      COUNT(*) FILTER (WHERE due_date = ${clientDate})::int AS today_total_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND due_date IS NOT NULL AND due_date < ${clientDate})::int AS overdue_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND due_date IS NOT NULL AND due_date > ${clientDate})::int AS upcoming_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND category = 'Getting Started')::int AS getting_started_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND category = 'Work')::int AS work_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND category = 'School')::int AS school_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND category = 'Personal')::int AS personal_count,
      COUNT(*) FILTER (WHERE status <> 'done' AND category = 'Errand')::int AS errand_count
    FROM tasks
    WHERE user_id = ${userId}
  `;
  const row = rows[0] as Record<string, unknown> | undefined;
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
}

export async function resolvePgSessionUser(req: Request): Promise<{
  user: AuthUser | null;
  credentialSource: 'bearer' | 'cookie' | null;
  tokenHash: string | null;
}> {
  const { token, source } = extractAuthCredentials(req);
  if (!token) {
    return { user: null, credentialSource: null, tokenHash: null };
  }
  const tokenHash = hashSessionToken(token);
  const { sql } = getDb();
  const rows = await sql`
    SELECT u.id, u.email, u.display_name, u.auth_provider
    FROM sessions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash}
      AND s.expires_at > NOW()
    LIMIT 1
  `;
  if (rows.length === 0) {
    return { user: null, credentialSource: source, tokenHash };
  }
  return {
    user: mapUserRow(rows[0] as Record<string, unknown>),
    credentialSource: source,
    tokenHash,
  };
}

export function mapTaskRow(row: Record<string, unknown>): Task {
  let parsedSubtasks: Subtask[] = [];
  if (Array.isArray(row.subtasks)) {
    parsedSubtasks = row.subtasks as Subtask[];
  } else if (typeof row.subtasks === 'string') {
    try {
      const parsed = JSON.parse(row.subtasks);
      if (Array.isArray(parsed)) parsedSubtasks = parsed;
    } catch {
      parsedSubtasks = [];
    }
  }

  const rawRepeat = typeof row.repeat_rule === 'string' ? row.repeat_rule : 'none';
  const repeat = rawRepeat === 'daily' || rawRepeat === 'weekly' ? rawRepeat : 'none';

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
    subtasks: parsedSubtasks.map((st) => ({
      id: String(st.id),
      title: String(st.title ?? ''),
      done: Boolean(st.done),
    })),
    photoKey: row.photo_key ? String(row.photo_key) : null,
    photoMime: row.photo_mime ? String(row.photo_mime) : null,
    photoUrl: row.photo_url
      ? String(row.photo_url)
      : row.photo_key
        ? `/api/photos/${encodeURIComponent(String(row.photo_key))}`
        : null,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : row.created_at
          ? new Date(String(row.created_at)).toISOString()
          : new Date().toISOString(),
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at
          ? new Date(String(row.updated_at)).toISOString()
          : new Date().toISOString(),
  };
}

export function mapSettingsRow(row: Record<string, unknown> | undefined): UserSettings {
  if (!row) {
    return normalizeUserSettings(undefined);
  }
  let prefs = row.preferences;
  if (typeof prefs === 'string') {
    try {
      prefs = JSON.parse(prefs);
    } catch {
      prefs = {};
    }
  }
  return normalizeUserSettings({
    themeMode: row.theme_mode,
    themePalette: row.theme_palette,
    darkMode: row.dark_mode,
    soundEnabled: row.sound_enabled,
    sortBy: row.sort_by,
    preferences: prefs,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : typeof row.updated_at === 'string'
          ? row.updated_at
          : undefined,
  });
}
