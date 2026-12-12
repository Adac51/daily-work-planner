import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  formatDueLabel,
  formatScheduledCountLabel,
  formatShortDueChip,
  formatTaskCountLabel,
  formatTodayProgressLabel,
  partitionInboxTasks,
} from './tasks.ts';

const FIXED_NOW = new Date(2026, 11, 11, 10, 0, 0);

test('count and progress labels preserve exact spaces', () => {
  assert.equal(formatTaskCountLabel(0), '0 tasks');
  assert.equal(formatTaskCountLabel(1), '1 task');
  assert.equal(formatTaskCountLabel(6), '6 tasks');
  assert.equal(formatScheduledCountLabel(0), '0 tasks scheduled');
  assert.equal(formatScheduledCountLabel(1), '1 task scheduled');
  assert.equal(formatScheduledCountLabel(5), '5 tasks scheduled');
  assert.equal(formatTodayProgressLabel(0, 1), '0 of 1 task done today');
  assert.equal(formatTodayProgressLabel(1, 6), '1 of 6 tasks done today');
  assert.equal(formatDueLabel('2026-12-11', '16:00', FIXED_NOW), 'Today at 4:00 PM');
  assert.equal(formatShortDueChip('2026-12-11', '16:00', FIXED_NOW), 'Today 4 PM');
});

test('partitionInboxTasks separates active tasks cleanly into Overdue, Today, Upcoming, and Unsorted', () => {
  const sections = partitionInboxTasks(
    [
      {
        id: '1',
        title: 'Past bill',
        notes: '',
        dueDate: '2026-12-10',
        dueTime: null,
        reminderTime: null,
        repeat: 'none',
        isFocus: false,
        recurrenceSpawned: false,
        priority: 'None',
        category: 'Inbox',
        status: 'todo',
        subtasks: [],
        photoKey: null,
        photoMime: null,
        photoUrl: null,
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-10T08:00:00.000Z',
      },
      {
        id: '2',
        title: 'Garri at 4pm',
        notes: '',
        dueDate: '2026-12-11',
        dueTime: '16:00',
        reminderTime: '16:00',
        repeat: 'none',
        isFocus: false,
        recurrenceSpawned: false,
        priority: 'None',
        category: 'Inbox',
        status: 'todo',
        subtasks: [],
        photoKey: null,
        photoMime: null,
        photoUrl: null,
        createdAt: '2026-12-11T08:00:00.000Z',
        updatedAt: '2026-12-11T08:00:00.000Z',
      },
      {
        id: '3',
        title: 'Future sprint',
        notes: '',
        dueDate: '2026-12-14',
        dueTime: null,
        reminderTime: null,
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
        createdAt: '2026-12-11T09:00:00.000Z',
        updatedAt: '2026-12-11T09:00:00.000Z',
      },
      {
        id: '4',
        title: 'Undated project note',
        notes: '',
        dueDate: null,
        dueTime: null,
        reminderTime: null,
        repeat: 'none',
        isFocus: false,
        recurrenceSpawned: false,
        priority: 'None',
        category: 'Work',
        status: 'todo',
        subtasks: [],
        photoKey: null,
        photoMime: null,
        photoUrl: null,
        createdAt: '2026-12-11T10:00:00.000Z',
        updatedAt: '2026-12-11T10:00:00.000Z',
      },
    ],
    '2026-12-11'
  );

  assert.deepEqual(sections.overdue.map((t) => t.id), ['1']);
  assert.deepEqual(sections.today.map((t) => t.id), ['2']);
  assert.deepEqual(sections.upcoming.map((t) => t.id), ['3']);
  assert.deepEqual(sections.unsorted.map((t) => t.id), ['4']);
  assert.deepEqual(sections.completed, []);
});

test('UI components contain expected spaced copy with zero run-together strings', () => {
  const root = process.cwd();
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(root, 'src/components/Sidebar.tsx'), 'utf8');
  const quickAddSrc = fs.readFileSync(path.join(root, 'src/components/QuickAddComposer.tsx'), 'utf8');
  const helpSrc = fs.readFileSync(path.join(root, 'src/components/HelpModal.tsx'), 'utf8');
  const calendarSrc = fs.readFileSync(path.join(root, 'src/components/CalendarView.tsx'), 'utf8');

  assert.ok(appSrc.includes('Enjoy the calm — or add your next priority whenever you are ready.'));
  assert.ok(appSrc.includes('Search tasks, projects, notes, or labels...'));
  assert.ok(appSrc.includes('All Tasks'));
  assert.ok(sidebarSrc.includes('Getting Started'));
  assert.ok(sidebarSrc.includes('My Projects'));
  assert.ok(quickAddSrc.includes('Task name e.g. Buy milk tomorrow 9am #Personal p1'));
  assert.ok(helpSrc.includes('Buy milk tomorrow 9am'));
  assert.ok(helpSrc.includes('Learn 5 phrases daily at 8pm'));
  assert.ok(calendarSrc.includes('formatScheduledCountLabel'));

  const combined = `${appSrc}\n${sidebarSrc}\n${quickAddSrc}\n${helpSrc}\n${calendarSrc}`;
  for (const broken of [
    '>0tasks<',
    '>1task<',
    '0of1',
    '1of6',
    '5tasks',
    'taskscheduled',
    'tasksscheduled',
    'GettingStarted',
    'Enjoythecalm',
    'Searchtasks',
    '"AllTasks"',
    "'AllTasks'",
    '>AllTasks<',
  ]) {
    assert.equal(combined.includes(broken), false, `Found run-together string: ${broken}`);
  }
});
