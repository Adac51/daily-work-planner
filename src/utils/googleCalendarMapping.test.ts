import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysToYmd,
  computeTaskCalendarSyncHash,
  googleEventToTaskPatch,
  taskToGoogleEventPayload,
} from './googleCalendarMapping.ts';

test('googleEventToTaskPatch maps all-day Google Calendar events without time', () => {
  const patch = googleEventToTaskPatch(
    {
      id: 'evt-all-day',
      summary: 'Team Offsite',
      description: 'Bring laptop',
      start: { date: '2026-12-15' },
      end: { date: '2026-12-16' },
    },
    'America/New_York'
  );

  assert.equal(patch.title, 'Team Offsite');
  assert.equal(patch.notes, 'Bring laptop');
  assert.equal(patch.dueDate, '2026-12-15');
  assert.equal(patch.dueTime, null);
  assert.equal(patch.durationMinutes, null);
});

test('googleEventToTaskPatch maps timed Google Calendar events into calendar timezone and computes duration', () => {
  const patch = googleEventToTaskPatch(
    {
      id: 'evt-timed',
      summary: 'Design Review',
      description: 'Review sprint deliverables',
      start: {
        dateTime: '2026-12-15T14:30:00Z',
        timeZone: 'UTC',
      },
      end: {
        dateTime: '2026-12-15T15:15:00Z',
        timeZone: 'UTC',
      },
    },
    'UTC'
  );

  assert.equal(patch.title, 'Design Review');
  assert.equal(patch.dueDate, '2026-12-15');
  assert.equal(patch.dueTime, '14:30');
  assert.equal(patch.durationMinutes, 45);
});

test('taskToGoogleEventPayload produces exclusive all-day end date for date-only tasks', () => {
  const payload = taskToGoogleEventPayload(
    {
      id: 'task-1',
      title: 'Pay rent',
      notes: 'Online portal',
      dueDate: '2026-12-31',
      dueTime: null,
      durationMinutes: null,
      status: 'todo',
    },
    'Africa/Lagos'
  );

  assert.ok(payload);
  assert.equal(payload.summary, 'Pay rent');
  assert.equal(payload.description, 'Online portal');
  assert.deepEqual(payload.start, { date: '2026-12-31' });
  assert.deepEqual(payload.end, { date: '2027-01-01' });
  assert.deepEqual(payload.extendedProperties, {
    private: { dwpTaskId: 'task-1' },
  });
});

test('taskToGoogleEventPayload handles late-evening timed tasks crossing midnight and done prefix', () => {
  const payload = taskToGoogleEventPayload(
    {
      id: 'task-2',
      title: 'Late deployment',
      notes: '',
      dueDate: '2026-12-15',
      dueTime: '23:45',
      durationMinutes: 45,
      status: 'done',
    },
    'America/New_York'
  );

  assert.ok(payload);
  assert.equal(payload.summary, '[Done] Late deployment');
  assert.deepEqual(payload.start, {
    dateTime: '2026-12-15T23:45:00',
    timeZone: 'America/New_York',
  });
  assert.deepEqual(payload.end, {
    dateTime: '2026-12-16T00:30:00',
    timeZone: 'America/New_York',
  });
});

test('taskToGoogleEventPayload returns null for undated tasks', () => {
  const payload = taskToGoogleEventPayload({
    id: 'task-undated',
    title: 'Backlog idea',
    notes: '',
    dueDate: null,
    dueTime: null,
    durationMinutes: null,
    status: 'todo',
  });
  assert.equal(payload, null);
});

test('computeTaskCalendarSyncHash is deterministic and reflects edits', () => {
  const h1 = computeTaskCalendarSyncHash({
    title: '  Call client ',
    notes: ' Follow up ',
    dueDate: '2026-12-15',
    dueTime: '16:00',
    durationMinutes: 30,
    status: 'todo',
  });
  const h2 = computeTaskCalendarSyncHash({
    title: 'Call client',
    notes: 'Follow up',
    dueDate: '2026-12-15',
    dueTime: '16:00',
    durationMinutes: 30,
    status: 'todo',
  });
  const h3 = computeTaskCalendarSyncHash({
    title: 'Call client',
    notes: 'Follow up',
    dueDate: '2026-12-15',
    dueTime: '16:30',
    durationMinutes: 30,
    status: 'todo',
  });

  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.equal(addDaysToYmd('2026-02-28', 1), '2026-03-01');
});
