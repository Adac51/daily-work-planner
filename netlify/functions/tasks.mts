import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import crypto from 'node:crypto';
import type { Category, Priority, RepeatRule, Subtask, Task, TaskStatus } from '../../src/types/task.ts';
import { getNextRepeatDueDate, resetSubtasksForNextOccurrence } from '../../src/utils/recurrence.ts';
import { parseTaskQueryParams } from '../../src/utils/taskQuery.ts';
import { isMutationCsrfSafe } from './lib/auth.ts';
import {
  ensureDatabaseReady,
  getDb,
  getUserSidebarCounts,
  mapTaskRow,
  resolvePgSessionUser,
} from './lib/db.ts';
import {
  createPgCalendarStoreAdapter,
  pushTaskDeleteToGoogleCalendar,
  pushTaskUpsertToGoogleCalendar,
} from './lib/googleCalendarService.ts';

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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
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
  if (!trimmed) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function sanitizeTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d{2}:\d{2}$/.test(trimmed) ? trimmed : null;
}

function sanitizePhotoKey(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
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

function extractTaskId(reqUrl: string): string | null {
  const url = new URL(reqUrl);
  const match = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function userOwnsPhoto(photoKey: string, userId: string): Promise<boolean> {
  const { sql } = getDb();
  const rows = await sql`
    SELECT key FROM photos WHERE key = ${photoKey} AND user_id = ${userId} LIMIT 1
  `;
  return rows.length > 0;
}

export default async function handler(req: Request): Promise<Response> {
  try {
    const reqUrl = new URL(req.url);
    const query = parseTaskQueryParams(reqUrl.searchParams);
    const clientDate = query.clientDate;
    await ensureDatabaseReady();

    const { user, credentialSource } = await resolvePgSessionUser(req);
    if (!user) {
      return jsonResponse({ error: 'Please sign in to access your tasks.' }, 401);
    }
    if (!isMutationCsrfSafe(req, credentialSource)) {
      return jsonResponse({ error: 'Invalid request origin.' }, 403);
    }

    const { sql } = getDb();
    const taskId = extractTaskId(req.url);

    if (req.method === 'GET' && !taskId) {
      const countsPromise = getUserSidebarCounts(user.id, clientDate);

      if (query.view === 'today') {
        const [rows, counts] = await Promise.all([
          sql`
            SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
            FROM tasks
            WHERE user_id = ${user.id}
              AND status <> 'done'
              AND (
                due_date = ${query.clientDate}
                OR due_date < ${query.clientDate}
              )
            ORDER BY
              COALESCE(due_date, '9999-12-31') ASC,
              CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
              COALESCE(due_time, '') ASC,
              created_at ASC
          `,
          countsPromise,
        ]);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount: tasks.length,
          page: 1,
          pageSize: tasks.length,
          hasMore: false,
          counts,
        });
      }

      if (query.view === 'myDay') {
        const [rows, counts] = await Promise.all([
          sql`
            SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
            FROM tasks
            WHERE user_id = ${user.id}
              AND status <> 'done'
              AND due_date = ${query.clientDate}
            ORDER BY
              CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
              COALESCE(due_time, '') ASC,
              created_at ASC
          `,
          countsPromise,
        ]);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount: tasks.length,
          page: 1,
          pageSize: tasks.length,
          hasMore: false,
          counts,
        });
      }

      if (query.view === 'upcoming') {
        const [rows, counts] = await Promise.all([
          sql`
            SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
            FROM tasks
            WHERE user_id = ${user.id}
              AND status <> 'done'
              AND due_date IS NOT NULL
              AND due_date > ${query.clientDate}
            ORDER BY
              due_date ASC,
              CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
              COALESCE(due_time, '') ASC,
              created_at ASC
          `,
          countsPromise,
        ]);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount: tasks.length,
          page: 1,
          pageSize: tasks.length,
          hasMore: false,
          counts,
        });
      }

      if (query.view === 'calendar') {
        const [rows, counts] = await Promise.all([
          query.startDate && query.endDate
            ? sql`
                SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
                FROM tasks
                WHERE user_id = ${user.id}
                  AND status <> 'done'
                  AND due_date >= ${query.startDate}
                  AND due_date <= ${query.endDate}
                ORDER BY
                  due_date ASC,
                  CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                  COALESCE(due_time, '') ASC,
                  created_at ASC
              `
            : sql`
                SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
                FROM tasks
                WHERE user_id = ${user.id}
                  AND status <> 'done'
                  AND due_date IS NOT NULL
                ORDER BY
                  due_date ASC,
                  CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                  COALESCE(due_time, '') ASC,
                  created_at ASC
              `,
          countsPromise,
        ]);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount: tasks.length,
          page: 1,
          pageSize: tasks.length,
          hasMore: false,
          counts,
        });
      }

      if (query.view === 'board') {
        const [rows, counts] = await Promise.all([
          sql`
            SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
            FROM tasks
            WHERE user_id = ${user.id}
              AND status <> 'done'
            ORDER BY CASE status WHEN 'todo' THEN 0 ELSE 1 END ASC,
                     CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                     COALESCE(due_date, '9999-12-31') ASC,
                     CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                     COALESCE(due_time, '') ASC,
                     created_at ASC
          `,
          countsPromise,
        ]);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount: tasks.length,
          page: 1,
          pageSize: tasks.length,
          hasMore: false,
          counts,
        });
      }

      if (query.view === 'completed') {
        const offset = (query.page - 1) * query.pageSize;
        const [countRows, counts, rows] = await Promise.all([
          sql`
            SELECT COUNT(*)::int AS total
            FROM tasks
            WHERE user_id = ${user.id}
              AND status = 'done'
              AND (${query.category}::text IS NULL OR category = ${query.category})
              AND (${query.priority}::text IS NULL OR priority = ${query.priority})
          `,
          countsPromise,
          sql`
            SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
            FROM tasks
            WHERE user_id = ${user.id}
              AND status = 'done'
              AND (${query.category}::text IS NULL OR category = ${query.category})
              AND (${query.priority}::text IS NULL OR priority = ${query.priority})
            ORDER BY updated_at DESC, created_at DESC
            LIMIT ${query.pageSize}
            OFFSET ${offset}
          `,
        ]);
        const totalCount = Number(countRows[0]?.total ?? 0);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount,
          page: query.page,
          pageSize: query.pageSize,
          hasMore: offset + tasks.length < totalCount,
          counts,
        });
      }

      if (query.view === 'inbox') {
        const [rows, counts] = await Promise.all([
          query.sortBy === 'priority'
            ? sql`
                SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
                FROM tasks
                WHERE user_id = ${user.id}
                  AND (${query.priority}::text IS NULL OR priority = ${query.priority})
                  AND (
                    ${query.doneFilter}::text = 'all'
                    OR (${query.doneFilter}::text = 'done' AND status = 'done')
                    OR (${query.doneFilter}::text = 'not_done' AND status <> 'done')
                  )
                  AND (
                    ${query.searchPattern}::text IS NULL
                    OR LOWER(title) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(notes) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(category) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(COALESCE(label, '')) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(priority) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(subtasks::text) LIKE ${query.searchPattern} ESCAPE '\'
                  )
                ORDER BY
                  CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
                  CASE priority WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 WHEN 'Low' THEN 2 ELSE 3 END ASC,
                  CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                  COALESCE(due_date, '9999-12-31') ASC,
                  CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                  COALESCE(due_time, '') ASC,
                  created_at ASC
              `
            : sql`
                SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
                FROM tasks
                WHERE user_id = ${user.id}
                  AND (${query.priority}::text IS NULL OR priority = ${query.priority})
                  AND (
                    ${query.doneFilter}::text = 'all'
                    OR (${query.doneFilter}::text = 'done' AND status = 'done')
                    OR (${query.doneFilter}::text = 'not_done' AND status <> 'done')
                  )
                  AND (
                    ${query.searchPattern}::text IS NULL
                    OR LOWER(title) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(notes) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(category) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(COALESCE(label, '')) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(priority) LIKE ${query.searchPattern} ESCAPE '\'
                    OR LOWER(subtasks::text) LIKE ${query.searchPattern} ESCAPE '\'
                  )
                ORDER BY
                  CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
                  CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                  COALESCE(due_date, '9999-12-31') ASC,
                  CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                  COALESCE(due_time, '') ASC,
                  created_at ASC
              `,
          countsPromise,
        ]);
        const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
        return jsonResponse({
          tasks,
          totalCount: tasks.length,
          page: 1,
          pageSize: tasks.length,
          hasMore: false,
          counts,
        });
      }

      // view === 'all' (paginated cross-project or selected project)
      const effectiveCategory = query.category;
      const offset = (query.page - 1) * query.pageSize;

      const [countRows, counts, rows] = await Promise.all([
        sql`
          SELECT COUNT(*)::int AS total
          FROM tasks
          WHERE user_id = ${user.id}
            AND (${effectiveCategory}::text IS NULL OR category = ${effectiveCategory})
            AND (${query.priority}::text IS NULL OR priority = ${query.priority})
            AND (
              ${query.doneFilter}::text = 'all'
              OR (${query.doneFilter}::text = 'done' AND status = 'done')
              OR (${query.doneFilter}::text = 'not_done' AND status <> 'done')
            )
            AND (
              ${query.searchPattern}::text IS NULL
              OR LOWER(title) LIKE ${query.searchPattern} ESCAPE '\'
              OR LOWER(notes) LIKE ${query.searchPattern} ESCAPE '\'
              OR LOWER(category) LIKE ${query.searchPattern} ESCAPE '\'
              OR LOWER(COALESCE(label, '')) LIKE ${query.searchPattern} ESCAPE '\'
              OR LOWER(priority) LIKE ${query.searchPattern} ESCAPE '\'
              OR LOWER(subtasks::text) LIKE ${query.searchPattern} ESCAPE '\'
            )
        `,
        countsPromise,
        query.sortBy === 'priority'
          ? sql`
              SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
              FROM tasks
              WHERE user_id = ${user.id}
                AND (${effectiveCategory}::text IS NULL OR category = ${effectiveCategory})
                AND (${query.priority}::text IS NULL OR priority = ${query.priority})
                AND (
                  ${query.doneFilter}::text = 'all'
                  OR (${query.doneFilter}::text = 'done' AND status = 'done')
                  OR (${query.doneFilter}::text = 'not_done' AND status <> 'done')
                )
                AND (
                  ${query.searchPattern}::text IS NULL
                  OR LOWER(title) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(notes) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(category) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(COALESCE(label, '')) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(priority) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(subtasks::text) LIKE ${query.searchPattern} ESCAPE '\'
                )
              ORDER BY
                CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
                CASE priority WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 WHEN 'Low' THEN 2 ELSE 3 END ASC,
                CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_date, '9999-12-31') ASC,
                CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_time, '') ASC,
                created_at ASC
              LIMIT ${query.pageSize}
              OFFSET ${offset}
            `
          : sql`
              SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
              FROM tasks
              WHERE user_id = ${user.id}
                AND (${effectiveCategory}::text IS NULL OR category = ${effectiveCategory})
                AND (${query.priority}::text IS NULL OR priority = ${query.priority})
                AND (
                  ${query.doneFilter}::text = 'all'
                  OR (${query.doneFilter}::text = 'done' AND status = 'done')
                  OR (${query.doneFilter}::text = 'not_done' AND status <> 'done')
                )
                AND (
                  ${query.searchPattern}::text IS NULL
                  OR LOWER(title) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(notes) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(category) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(COALESCE(label, '')) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(priority) LIKE ${query.searchPattern} ESCAPE '\'
                  OR LOWER(subtasks::text) LIKE ${query.searchPattern} ESCAPE '\'
                )
              ORDER BY
                CASE WHEN status = 'done' THEN 1 ELSE 0 END ASC,
                CASE WHEN due_date IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_date, '9999-12-31') ASC,
                CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                COALESCE(due_time, '') ASC,
                created_at ASC
              LIMIT ${query.pageSize}
              OFFSET ${offset}
            `,
      ]);

      const totalCount = Number(countRows[0]?.total ?? 0);
      const tasks = rows.map((row) => mapTaskRow(row as Record<string, unknown>));
      return jsonResponse({
        tasks,
        totalCount,
        page: query.page,
        pageSize: query.pageSize,
        hasMore: offset + tasks.length < totalCount,
        counts,
      });
    }

    if (req.method === 'POST' && !taskId) {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
      }

      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (!title) {
        return jsonResponse({ error: 'Task title is required.' }, 400);
      }

      const id = crypto.randomUUID();
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 4000) : '';
      const dueDate = sanitizeDate(body.dueDate);
      const dueTime = sanitizeTime(body.dueTime);
      const reminderTime = sanitizeTime(body.reminderTime);
      const repeat: RepeatRule = VALID_REPEATS.has(body.repeat as RepeatRule)
        ? (body.repeat as RepeatRule)
        : 'none';
      const isFocus = Boolean(body.isFocus);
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
      if (photoKey && !(await userOwnsPhoto(photoKey, user.id))) {
        return jsonResponse({ error: 'Photo attachment could not be verified.' }, 403);
      }
      const photoMime = photoKey && typeof body.photoMime === 'string' ? body.photoMime.slice(0, 100) : null;
      const photoUrl = photoKey ? `/api/photos/${encodeURIComponent(photoKey)}` : null;

      const inserted = await sql`
        INSERT INTO tasks (
          id, user_id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url
        )
        VALUES (
          ${id},
          ${user.id},
          ${title.slice(0, 300)},
          ${notes},
          ${dueDate},
          ${dueTime},
          ${reminderTime},
          ${repeat},
          ${isFocus},
          ${false},
          ${priority},
          ${category},
          ${label},
          ${durationMinutes},
          ${status},
          CAST(${JSON.stringify(subtasks)} AS jsonb),
          ${photoKey},
          ${photoMime},
          ${photoUrl}
        )
        RETURNING id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
      `;
      const createdTask = mapTaskRow(inserted[0] as Record<string, unknown>);
      await pushTaskUpsertToGoogleCalendar(createPgCalendarStoreAdapter(), user.id, createdTask);
      const counts = await getUserSidebarCounts(user.id, clientDate);
      return jsonResponse({ task: createdTask, counts }, 201);
    }

    if ((req.method === 'PATCH' || req.method === 'PUT') && taskId) {
      const existingRows = await sql`
        SELECT id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
        FROM tasks
        WHERE id = ${taskId} AND user_id = ${user.id}
      `;
      if (existingRows.length === 0) {
        return jsonResponse({ error: 'Task not found.' }, 404);
      }

      const existing = mapTaskRow(existingRows[0] as Record<string, unknown>);
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
      }

      const nextTitle =
        'title' in body
          ? typeof body.title === 'string'
            ? body.title.trim()
            : ''
          : existing.title;
      if (!nextTitle) {
        return jsonResponse({ error: 'Task title cannot be empty.' }, 400);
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
      if (nextPhotoKey && nextPhotoKey !== existing.photoKey && !(await userOwnsPhoto(nextPhotoKey, user.id))) {
        return jsonResponse({ error: 'Photo attachment could not be verified.' }, 403);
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
          : existing.recurrenceSpawned || shouldSpawnNext;

      const updated = await sql`
        UPDATE tasks
        SET
          title = ${nextTitle.slice(0, 300)},
          notes = ${nextNotes},
          due_date = ${nextDueDate},
          due_time = ${nextDueTime},
          reminder_time = ${nextReminderTime},
          repeat_rule = ${nextRepeat},
          is_focus = ${nextIsFocus},
          recurrence_spawned = ${nextRecurrenceSpawned},
          priority = ${nextPriority},
          category = ${nextCategory},
          label = ${nextLabel},
          duration_minutes = ${nextDuration},
          status = ${nextStatus},
          subtasks = CAST(${JSON.stringify(nextSubtasks)} AS jsonb),
          photo_key = ${nextPhotoKey},
          photo_mime = ${nextPhotoMime},
          photo_url = ${nextPhotoUrl},
          updated_at = NOW()
        WHERE id = ${taskId} AND user_id = ${user.id}
        RETURNING id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
      `;

      let createdRecurringTask: Task | null = null;
      if (shouldSpawnNext) {
        const nextOccurId = crypto.randomUUID();
        const nextOccurDueDate = getNextRepeatDueDate(nextDueDate, nextRepeat, clientDate);
        const nextOccurSubtasks = resetSubtasksForNextOccurrence(nextSubtasks);
        const insertedRecurring = await sql`
          INSERT INTO tasks (
            id, user_id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url
          )
          VALUES (
            ${nextOccurId},
            ${user.id},
            ${nextTitle.slice(0, 300)},
            ${nextNotes},
            ${nextOccurDueDate},
            ${nextDueTime},
            ${nextReminderTime},
            ${nextRepeat},
            ${nextIsFocus},
            ${false},
            ${nextPriority},
            ${nextCategory},
            ${nextLabel},
            ${nextDuration},
            ${'todo'},
            CAST(${JSON.stringify(nextOccurSubtasks)} AS jsonb),
            ${null},
            ${null},
            ${null}
          )
          RETURNING id, title, notes, due_date, due_time, reminder_time, repeat_rule, is_focus, recurrence_spawned, priority, category, label, duration_minutes, status, subtasks, photo_key, photo_mime, photo_url, created_at, updated_at
        `;
        if (insertedRecurring[0]) {
          createdRecurringTask = mapTaskRow(insertedRecurring[0] as Record<string, unknown>);
        }
      }

      const updatedTask = mapTaskRow(updated[0] as Record<string, unknown>);
      const calendarStore = createPgCalendarStoreAdapter();
      await pushTaskUpsertToGoogleCalendar(calendarStore, user.id, updatedTask);
      if (createdRecurringTask) {
        await pushTaskUpsertToGoogleCalendar(calendarStore, user.id, createdRecurringTask);
      }

      const counts = await getUserSidebarCounts(user.id, clientDate);
      return jsonResponse({
        task: updatedTask,
        createdRecurringTask,
        counts,
      });
    }

    if (req.method === 'DELETE' && taskId) {
      await pushTaskDeleteToGoogleCalendar(createPgCalendarStoreAdapter(), user.id, taskId);
      const deleted = await sql`
        DELETE FROM tasks
        WHERE id = ${taskId} AND user_id = ${user.id}
        RETURNING photo_key
      `;
      if (deleted.length === 0) {
        return jsonResponse({ error: 'Task not found.' }, 404);
      }
      await sql`DELETE FROM reminder_states WHERE task_id = ${taskId} AND user_id = ${user.id}`;
      const photoKey = deleted[0]?.photo_key ? String(deleted[0].photo_key) : null;
      if (photoKey) {
        try {
          await sql`DELETE FROM photos WHERE key = ${photoKey} AND user_id = ${user.id}`;
          const store = getStore({ name: 'task-photos', consistency: 'strong' });
          await store.delete(photoKey);
          await store.delete(`thumb-${photoKey}`);
        } catch (blobErr) {
          console.error('Failed to delete task photo blob:', blobErr);
        }
      }
      const counts = await getUserSidebarCounts(user.id, clientDate);
      return jsonResponse({ deleted: taskId, counts });
    }

    return jsonResponse({ error: 'Method not allowed.' }, 405);
  } catch (error) {
    console.error('Tasks API error:', error);
    const message = error instanceof Error ? error.message : 'Unexpected server error.';
    return jsonResponse({ error: message }, 500);
  }
}

export const config: Config = {
  path: ['/api/tasks', '/api/tasks/*'],
};
