import type { Task } from '../types/task.ts';
import { buildReminderKey } from './sound.ts';
import { getLocalDateString } from './tasks.ts';

export type SharedReminderAction = 'active' | 'dismissed' | 'snoozed';

export interface SharedReminderState {
  id: string;
  reminderKey: string;
  taskId: string;
  action: SharedReminderAction;
  snoozedUntilMs: number | null;
  updatedAt: string;
}

export function mergeSharedReminderStates(
  states: readonly SharedReminderState[],
  nowMs: number = Date.now()
): {
  dismissedKeys: Record<string, boolean>;
  snoozedUntilByKey: Record<string, number>;
} {
  const dismissedKeys: Record<string, boolean> = {};
  const snoozedUntilByKey: Record<string, number> = {};

  for (const state of states) {
    if (!state.reminderKey) continue;
    if (state.action === 'dismissed') {
      dismissedKeys[state.reminderKey] = true;
      delete snoozedUntilByKey[state.reminderKey];
    } else if (
      state.action === 'snoozed' &&
      typeof state.snoozedUntilMs === 'number' &&
      state.snoozedUntilMs > nowMs
    ) {
      snoozedUntilByKey[state.reminderKey] = state.snoozedUntilMs;
      delete dismissedKeys[state.reminderKey];
    } else {
      delete dismissedKeys[state.reminderKey];
      delete snoozedUntilByKey[state.reminderKey];
    }
  }

  return { dismissedKeys, snoozedUntilByKey };
}

export function computeReminderFireAtMs(
  task: Pick<Task, 'dueDate' | 'reminderTime' | 'status'>,
  refNow: Date = new Date()
): number | null {
  if (task.status === 'done' || !task.reminderTime) return null;
  const match = task.reminderTime.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const targetDateStr = task.dueDate || getLocalDateString(refNow);
  const dateParts = targetDateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dateParts) return null;

  const year = Number(dateParts[1]);
  const month = Number(dateParts[2]) - 1;
  const day = Number(dateParts[3]);
  const localFireDate = new Date(year, month, day, hours, minutes, 0, 0);
  const ms = localFireDate.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Filters active reminders to tasks that still exist, are incomplete, and whose
 * reminder time is due without belonging to deleted or stale tasks.
 */
export function selectVisibleInAppReminders(
  tasks: readonly Task[],
  now: Date,
  dismissedKeys: Readonly<Record<string, boolean>>
): Array<{ task: Task; reminderKey: string; fireAtMs: number | null }> {
  const results: Array<{ task: Task; reminderKey: string; fireAtMs: number | null }> = [];
  const todayStr = getLocalDateString(now);

  for (const task of tasks) {
    if (task.status === 'done' || !task.reminderTime) continue;
    const effectiveDate = task.dueDate || todayStr;
    if (effectiveDate > todayStr) continue;

    const fireAtMs = computeReminderFireAtMs(task, now);
    if (fireAtMs === null || now.getTime() < fireAtMs) continue;

    // Auto-expire reminders older than 12 hours so stale past notices disappear cleanly
    if (now.getTime() - fireAtMs > 12 * 60 * 60 * 1000) continue;

    const reminderKey = buildReminderKey(task);
    if (dismissedKeys[reminderKey]) continue;

    results.push({ task, reminderKey, fireAtMs });
  }

  return results;
}
