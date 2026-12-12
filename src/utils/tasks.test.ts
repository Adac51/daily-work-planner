import test from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '../types/task';
import { buildMonthGrid, summarizeTasksByDate } from './calendar';
import { getNextRepeatDueDate, resetSubtasksForNextOccurrence } from './recurrence';
import {
  filterAndSortTasks,
  formatDueLabel,
  getTodayProgress,
  isReminderDue,
  isTaskOverdue,
  splitMyDayTasks,
  type FilterOptions,
} from './tasks';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id ?? 't-1',
    title: overrides.title ?? 'Sample task',
    notes: overrides.notes ?? '',
    dueDate: overrides.dueDate !== undefined ? overrides.dueDate : '2026-12-09',
    dueTime: overrides.dueTime !== undefined ? overrides.dueTime : '14:00',
    reminderTime: overrides.reminderTime !== undefined ? overrides.reminderTime : null,
    repeat: overrides.repeat ?? 'none',
    isFocus: overrides.isFocus ?? false,
    recurrenceSpawned: overrides.recurrenceSpawned ?? false,
    priority: overrides.priority ?? 'Medium',
    category: overrides.category ?? 'Work',
    status: overrides.status ?? 'todo',
    subtasks: overrides.subtasks ?? [],
    photoKey: overrides.photoKey ?? null,
    photoMime: overrides.photoMime ?? null,
    photoUrl: overrides.photoUrl ?? null,
    createdAt: overrides.createdAt ?? '2026-12-09T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-09T08:00:00.000Z',
  };
}

const FIXED_NOW = new Date(2026, 11, 9, 12, 0, 0); // 2026-12-09 12:00 local

const DEFAULT_OPTIONS: FilterOptions = {
  view: 'today',
  category: 'All',
  priority: 'All',
  doneFilter: 'all',
  search: '',
  sortBy: 'dueDate',
};

test('isTaskOverdue detects past date and earlier time today, ignoring done tasks', () => {
  const pastDay = makeTask({ dueDate: '2026-12-08', dueTime: '23:59', status: 'todo' });
  const pastTimeToday = makeTask({ dueDate: '2026-12-09', dueTime: '09:30', status: 'doing' });
  const futureTimeToday = makeTask({ dueDate: '2026-12-09', dueTime: '15:00', status: 'todo' });
  const donePast = makeTask({ dueDate: '2026-12-08', dueTime: '09:00', status: 'done' });
  const noDate = makeTask({ dueDate: null, dueTime: null, status: 'todo' });

  assert.equal(isTaskOverdue(pastDay, FIXED_NOW), true);
  assert.equal(isTaskOverdue(pastTimeToday, FIXED_NOW), true);
  assert.equal(isTaskOverdue(futureTimeToday, FIXED_NOW), false);
  assert.equal(isTaskOverdue(donePast, FIXED_NOW), false);
  assert.equal(isTaskOverdue(noDate, FIXED_NOW), false);
});

test('getTodayProgress counts ONLY tasks due today (excluding overdue and future)', () => {
  const tasks = [
    makeTask({ id: '1', dueDate: '2026-12-09', status: 'done' }),
    makeTask({ id: '2', dueDate: '2026-12-09', status: 'done' }),
    makeTask({ id: '3', dueDate: '2026-12-09', status: 'done' }),
    makeTask({ id: '4', dueDate: '2026-12-09', status: 'doing' }),
    makeTask({ id: '5', dueDate: '2026-12-09', status: 'todo' }),
    makeTask({ id: '6', dueDate: '2026-12-08', status: 'todo' }), // active overdue (not counted in Today progress)
    makeTask({ id: '7', dueDate: '2026-12-07', status: 'done', updatedAt: '2026-12-09T14:00:00.000Z' }),
    makeTask({ id: '8', dueDate: '2026-12-07', status: 'done', updatedAt: '2026-12-07T14:00:00.000Z' }),
    makeTask({ id: '9', dueDate: '2026-12-10', status: 'done' }), // tomorrow
  ];

  const progress = getTodayProgress(tasks, FIXED_NOW);
  assert.deepEqual(progress, { doneCount: 3, totalCount: 5, percent: 60 });
});

test('Today view is strictly chronological (overdue oldest->newest, timed, untimed, completed last, createdAt ASC)', () => {
  const tasks = [
    makeTask({ id: 'today-untimed', title: 'Untimed today', dueDate: '2026-12-09', dueTime: null }),
    makeTask({ id: 'today-2', title: 'Second at 17:00', dueDate: '2026-12-09', dueTime: '17:00', createdAt: '2026-12-09T09:00:00.000Z' }),
    makeTask({ id: 'today-1', title: 'First at 17:00', dueDate: '2026-12-09', dueTime: '17:00', createdAt: '2026-12-09T08:00:00.000Z' }),
    makeTask({ id: 'today-early', title: 'Pinned early', dueDate: '2026-12-09', dueTime: '09:00', isFocus: true }),
    makeTask({ id: 'overdue-low', title: 'Overdue low', dueDate: '2026-12-08', dueTime: '10:00', priority: 'Low' }),
    makeTask({ id: 'done-today', title: 'Done today', dueDate: '2026-12-09', dueTime: '08:00', status: 'done' }),
    makeTask({ id: 'upcoming', title: 'Tomorrow task', dueDate: '2026-12-10', dueTime: '10:00' }),
  ];

  const result = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'today', sortBy: 'dueDate' },
    FIXED_NOW
  );

  assert.deepEqual(
    result.map((t) => t.id),
    ['overdue-low', 'today-early', 'today-1', 'today-2', 'today-untimed', 'done-today']
  );
});

test('Upcoming view includes strictly future tasks (> today) and Inbox includes only undated Inbox tasks', () => {
  const tasks = [
    makeTask({ id: 'overdue-todo', title: 'Overdue follow-up', dueDate: '2026-12-08', status: 'todo' }),
    makeTask({ id: 'overdue-done', title: 'Old completed', dueDate: '2026-12-08', status: 'done' }),
    makeTask({ id: 'today', title: 'Today item', dueDate: '2026-12-09', category: 'Work' }),
    makeTask({ id: 'tmrw-work', title: 'Client deck', dueDate: '2026-12-10', category: 'Work', priority: 'High' }),
    makeTask({ id: 'next-school', title: 'Biology essay', dueDate: '2026-12-12', category: 'School', priority: 'Medium', subtasks: [{ id: 's1', title: 'Outline thesis', done: false }] }),
  ];

  const upcomingAll = filterAndSortTasks(tasks, { ...DEFAULT_OPTIONS, view: 'upcoming' }, FIXED_NOW);
  assert.deepEqual(upcomingAll.map((t) => t.id), ['tmrw-work', 'next-school']);

  const schoolMatch = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'upcoming', category: 'School', search: 'outline' },
    FIXED_NOW
  );
  assert.deepEqual(schoolMatch.map((t) => t.id), ['next-school']);

  const inboxAll = filterAndSortTasks(
    [
      makeTask({ id: 'overdue', category: 'Work', dueDate: '2026-12-08', dueTime: '09:00' }),
      makeTask({ id: 'today', category: 'Personal', dueDate: '2026-12-09', dueTime: '16:00' }),
      makeTask({ id: 'in-dated', category: 'Inbox', dueDate: '2026-12-12' }),
      makeTask({ id: 'in-undated', category: 'Inbox', dueDate: null, dueTime: null }),
      makeTask({ id: 'wk-undated', category: 'Work', dueDate: null, dueTime: null }),
    ],
    { ...DEFAULT_OPTIONS, view: 'inbox' },
    FIXED_NOW
  );
  assert.deepEqual(inboxAll.map((t) => t.id), [
    'overdue',
    'today',
    'in-dated',
    'in-undated',
    'wk-undated',
  ]);
});

test('Done filter and priority sorting work in All tasks view', () => {
  const tasks = [
    makeTask({ id: 'low', priority: 'Low', status: 'todo', dueDate: '2026-12-09' }),
    makeTask({ id: 'high', priority: 'High', status: 'doing', dueDate: '2026-12-11' }),
    makeTask({ id: 'done', priority: 'High', status: 'done', dueDate: '2026-12-09' }),
  ];

  const notDoneSorted = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'all', doneFilter: 'not_done', sortBy: 'priority' },
    FIXED_NOW
  );
  assert.deepEqual(notDoneSorted.map((t) => t.id), ['high', 'low']);

  const doneOnly = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'all', doneFilter: 'done' },
    FIXED_NOW
  );
  assert.deepEqual(doneOnly.map((t) => t.id), ['done']);
});

test('formatDueLabel renders human-friendly labels', () => {
  assert.equal(formatDueLabel('2026-12-09', '15:30', FIXED_NOW), 'Today at 3:30 PM');
  assert.equal(formatDueLabel('2026-12-10', '09:00', FIXED_NOW), 'Tomorrow at 9:00 AM');
  assert.equal(formatDueLabel('2026-12-08', null, FIXED_NOW), 'Yesterday');
  assert.equal(formatDueLabel(null, null, FIXED_NOW), 'No due date');
});

test('All Tasks sorted by Due date places active chronological tasks first and completed tasks last', () => {
  const tasks = [
    makeTask({ id: 'future-todo', dueDate: '2026-12-11', dueTime: '09:00', status: 'todo' }),
    makeTask({ id: 'past-done', dueDate: '2026-12-07', dueTime: '15:00', status: 'done' }),
    makeTask({ id: 'today-done', dueDate: '2026-12-09', dueTime: '08:00', status: 'done' }),
    makeTask({ id: 'today-active', dueDate: '2026-12-09', dueTime: '17:00', status: 'todo' }),
    makeTask({ id: 'no-date', dueDate: null, dueTime: null, status: 'todo' }),
  ];

  const result = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'all', sortBy: 'dueDate' },
    FIXED_NOW
  );
  assert.deepEqual(
    result.map((t) => t.id),
    ['today-active', 'future-todo', 'no-date', 'past-done', 'today-done']
  );
});

test('isReminderDue highlights active tasks at or after reminder time', () => {
  const dueNow = makeTask({ dueDate: '2026-12-09', reminderTime: '12:00', status: 'todo' });
  const dueEarlier = makeTask({ dueDate: '2026-12-09', reminderTime: '10:30', status: 'doing' });
  const upcomingLaterToday = makeTask({ dueDate: '2026-12-09', reminderTime: '14:00', status: 'todo' });
  const completedTask = makeTask({ dueDate: '2026-12-09', reminderTime: '09:00', status: 'done' });
  const noReminder = makeTask({ dueDate: '2026-12-09', reminderTime: null, status: 'todo' });

  assert.equal(isReminderDue(dueNow, FIXED_NOW), true);
  assert.equal(isReminderDue(dueEarlier, FIXED_NOW), true);
  assert.equal(isReminderDue(upcomingLaterToday, FIXED_NOW), false);
  assert.equal(isReminderDue(completedTask, FIXED_NOW), false);
  assert.equal(isReminderDue(noReminder, FIXED_NOW), false);
});

test('My Day shows only today tasks in strict chronological order even when a later task is pinned', () => {
  const tasks = [
    makeTask({ id: 'overdue', dueDate: '2026-12-08', status: 'todo' }),
    makeTask({ id: 'tmrw', dueDate: '2026-12-10', status: 'todo' }),
    makeTask({ id: 't1', dueDate: '2026-12-09', dueTime: '16:00', priority: 'Low', status: 'todo' }),
    makeTask({ id: 't2', dueDate: '2026-12-09', dueTime: '10:00', priority: 'High', status: 'todo' }),
    makeTask({ id: 't3', dueDate: '2026-12-09', dueTime: '15:00', priority: 'Medium', status: 'todo', isFocus: true }),
    makeTask({ id: 't4', dueDate: '2026-12-09', dueTime: '11:00', priority: 'Medium', status: 'todo' }),
  ];

  const myDay = filterAndSortTasks(tasks, { ...DEFAULT_OPTIONS, view: 'myDay' }, FIXED_NOW);
  assert.deepEqual(myDay.map((t) => t.id), ['t2', 't4', 't3', 't1']);

  const { focusTasks, otherTasks } = splitMyDayTasks(myDay);
  assert.deepEqual(focusTasks.map((t) => t.id), ['t2', 't4', 't3']);
  assert.deepEqual(otherTasks.map((t) => t.id), ['t1']);
});

test('getNextRepeatDueDate and resetSubtasksForNextOccurrence advance daily and weekly occurrences', () => {
  assert.equal(getNextRepeatDueDate('2026-12-31', 'daily'), '2027-01-01');
  assert.equal(getNextRepeatDueDate('2026-12-28', 'weekly'), '2027-01-04');
  assert.equal(getNextRepeatDueDate('2026-12-09', 'none'), null);

  const reset = resetSubtasksForNextOccurrence([
    { id: 's1', title: 'Step 1', done: true },
    { id: 's2', title: 'Step 2', done: false },
  ]);
  assert.equal(reset.length, 2);
  assert.equal(reset[0].title, 'Step 1');
  assert.equal(reset[0].done, false);
  assert.notEqual(reset[0].id, 's1');
});

test('buildMonthGrid and summarizeTasksByDate build calendar grid and dot counts', () => {
  const cells = buildMonthGrid(2026, 11); // December 2026 (starts Tuesday Dec 1)
  assert.equal(cells.length, 35);
  assert.equal(cells[0].dateStr, '2026-11-29');
  assert.equal(cells[0].inCurrentMonth, false);
  assert.equal(cells[2].dateStr, '2026-12-01');
  assert.equal(cells[2].inCurrentMonth, true);

  const summary = summarizeTasksByDate(
    [
      makeTask({ id: 'a', dueDate: '2026-12-09', status: 'done' }),
      makeTask({ id: 'b', dueDate: '2026-12-09', status: 'todo' }),
      makeTask({ id: 'c', dueDate: '2026-12-08', status: 'todo' }),
    ],
    FIXED_NOW
  );
  assert.deepEqual(summary['2026-12-09'], { total: 2, done: 1, overdue: 0 });
  assert.deepEqual(summary['2026-12-08'], { total: 1, done: 0, overdue: 1 });
});

test('Completed view shows only completed tasks newest-first while active views exclude completed tasks when doneFilter is not_done', () => {
  const tasks = [
    makeTask({
      id: 'active-inbox',
      dueDate: null,
      category: 'Inbox',
      status: 'todo',
      updatedAt: '2026-12-09T10:00:00.000Z',
    }),
    makeTask({
      id: 'done-older',
      dueDate: '2026-12-09',
      category: 'Today' as never,
      status: 'done',
      updatedAt: '2026-12-09T09:00:00.000Z',
    }),
    makeTask({
      id: 'done-newest',
      dueDate: '2026-12-10',
      category: 'Work',
      status: 'done',
      updatedAt: '2026-12-09T18:30:00.000Z',
    }),
  ];

  const completedList = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'completed', doneFilter: 'done' },
    FIXED_NOW
  );
  assert.deepEqual(completedList.map((t) => t.id), ['done-newest', 'done-older']);

  const activeInbox = filterAndSortTasks(
    tasks,
    { ...DEFAULT_OPTIONS, view: 'inbox', doneFilter: 'not_done' },
    FIXED_NOW
  );
  assert.deepEqual(activeInbox.map((t) => t.id), ['active-inbox']);
});

