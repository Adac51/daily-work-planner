import type { Config } from '@netlify/functions';
import crypto from 'node:crypto';
import type { SharedReminderAction, SharedReminderState } from '../../src/utils/reminderSync.ts';
import { isMutationCsrfSafe } from './lib/auth.ts';
import { ensureDatabaseReady, getDb, resolvePgSessionUser } from './lib/db.ts';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

function mapReminderStateRow(row: Record<string, unknown>): SharedReminderState {
  const rawAction = String(row.action ?? 'active');
  const action: SharedReminderAction =
    rawAction === 'dismissed' || rawAction === 'snoozed' ? rawAction : 'active';
  return {
    id: String(row.id),
    reminderKey: String(row.reminder_key ?? ''),
    taskId: String(row.task_id ?? ''),
    action,
    snoozedUntilMs:
      typeof row.snoozed_until_ms === 'number'
        ? row.snoozed_until_ms
        : row.snoozed_until_ms
          ? Number(row.snoozed_until_ms)
          : null,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at
          ? new Date(String(row.updated_at)).toISOString()
          : new Date().toISOString(),
  };
}

export default async function handler(req: Request): Promise<Response> {
  try {
    await ensureDatabaseReady();
    const { user, credentialSource } = await resolvePgSessionUser(req);
    if (!user) {
      return jsonResponse({ error: 'Please sign in to access reminders.' }, 401);
    }
    if (!isMutationCsrfSafe(req, credentialSource)) {
      return jsonResponse({ error: 'Invalid request origin.' }, 403);
    }

    const { sql } = getDb();
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/api/reminders/state') {
      const rows = await sql`
        SELECT id, reminder_key, task_id, action, snoozed_until_ms, updated_at
        FROM reminder_states
        WHERE user_id = ${user.id}
        ORDER BY updated_at DESC
        LIMIT 250
      `;
      return jsonResponse({
        states: rows.map((row) => mapReminderStateRow(row as Record<string, unknown>)),
      });
    }

    if (req.method === 'POST' && pathname === '/api/reminders/action') {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const reminderKey =
        body && typeof body.reminderKey === 'string' ? body.reminderKey.trim() : '';
      const taskId = body && typeof body.taskId === 'string' ? body.taskId.trim() : '';
      const rawAction = body && typeof body.action === 'string' ? body.action.trim() : '';

      if (!reminderKey || !taskId || !['active', 'dismissed', 'snoozed'].includes(rawAction)) {
        return jsonResponse({ error: 'Invalid reminder action payload.' }, 400);
      }

      const action = rawAction as SharedReminderAction;
      const snoozedUntilMs =
        action === 'snoozed' &&
        typeof body?.snoozedUntilMs === 'number' &&
        Number.isFinite(body.snoozedUntilMs)
          ? Math.round(body.snoozedUntilMs)
          : null;

      const id = crypto.randomUUID();
      const rows = await sql`
        INSERT INTO reminder_states (id, user_id, reminder_key, task_id, action, snoozed_until_ms, updated_at)
        VALUES (${id}, ${user.id}, ${reminderKey}, ${taskId}, ${action}, ${snoozedUntilMs}, NOW())
        ON CONFLICT (user_id, reminder_key) DO UPDATE SET
          task_id = EXCLUDED.task_id,
          action = EXCLUDED.action,
          snoozed_until_ms = EXCLUDED.snoozed_until_ms,
          updated_at = NOW()
        RETURNING id, reminder_key, task_id, action, snoozed_until_ms, updated_at
      `;

      return jsonResponse({ state: mapReminderStateRow(rows[0] as Record<string, unknown>) });
    }

    return jsonResponse({ error: 'Reminder endpoint not found.' }, 404);
  } catch (error) {
    console.error('Reminders API error:', error);
    const message = error instanceof Error ? error.message : 'Unexpected reminders error.';
    return jsonResponse({ error: message }, 500);
  }
}

export const config: Config = {
  path: ['/api/reminders/state', '/api/reminders/action'],
};
