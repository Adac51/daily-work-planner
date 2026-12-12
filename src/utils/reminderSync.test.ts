import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task } from '../types/task.ts';
import {
  computeReminderFireAtMs,
  mergeSharedReminderStates,
  selectVisibleInAppReminders,
} from './reminderSync.ts';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Morning standup',
    notes: 'Sync notes',
    dueDate: '2026-12-10',
    dueTime: '09:00',
    reminderTime: '08:55',
    repeat: 'none',
    isFocus: false,
    recurrenceSpawned: false,
    priority: 'High',
    category: 'Work',
    status: 'todo',
    subtasks: [],
    photoKey: null,
    photoMime: null,
    photoUrl: null,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T08:00:00.000Z',
    ...overrides,
  };
}

test('mergeSharedReminderStates synchronizes dismissed states cleanly', () => {
  const nowMs = 1_700_000_000_000;
  const result = mergeSharedReminderStates(
    [
      {
        id: '1',
        reminderKey: 't1:2026-12-10:09:00',
        taskId: 't1',
        action: 'dismissed',
        snoozedUntilMs: null,
        updatedAt: new Date(nowMs).toISOString(),
      },
      {
        id: '2',
        reminderKey: 't2:2026-12-10:09:05',
        taskId: 't2',
        action: 'active',
        snoozedUntilMs: null,
        updatedAt: new Date(nowMs).toISOString(),
      },
    ],
    nowMs
  );

  assert.equal(result.dismissedKeys['t1:2026-12-10:09:00'], true);
  assert.equal(result.dismissedKeys['t2:2026-12-10:09:05'], undefined);
});

test('computeReminderFireAtMs computes local fire timestamps and ignores done tasks', () => {
  const refNow = new Date(2026, 11, 10, 8, 30, 0, 0);
  const dueTask = makeTask({ id: 't-due', dueDate: '2026-12-10', reminderTime: '08:55' });
  const doneTask = makeTask({ id: 't-done', status: 'done', reminderTime: '08:40' });

  const fireMs = computeReminderFireAtMs(dueTask, refNow);
  assert.equal(fireMs, new Date(2026, 11, 10, 8, 55, 0, 0).getTime());
  assert.equal(computeReminderFireAtMs(doneTask, refNow), null);
});

test('selectVisibleInAppReminders excludes dismissed, done, future, and >12h stale notices', () => {
  const now = new Date(2026, 11, 10, 14, 0, 0, 0);
  const dueRecent = makeTask({ id: 'recent', dueDate: '2026-12-10', reminderTime: '13:45' });
  const stalePast = makeTask({ id: 'stale', dueDate: '2026-12-09', reminderTime: '08:00' });
  const dismissed = makeTask({ id: 'dismissed', dueDate: '2026-12-10', reminderTime: '13:30' });
  const futureTask = makeTask({ id: 'future', dueDate: '2026-12-10', reminderTime: '16:00' });

  const visible = selectVisibleInAppReminders(
    [dueRecent, stalePast, dismissed, futureTask],
    now,
    { 'dismissed:2026-12-10:13:30': true }
  );

  assert.deepEqual(
    visible.map((item) => item.task.id),
    ['recent']
  );
});
