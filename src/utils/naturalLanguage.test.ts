import assert from 'node:assert/strict';
import test from 'node:test';
import { parseQuickAddText } from './naturalLanguage.ts';

const FIXED_NOW = new Date(2026, 11, 11, 10, 0, 0); // Fri Dec 11, 2026

test('parseQuickAddText handles "get groceries at 9 pm" -> Today 21:00 and automatic reminder', () => {
  const parsed = parseQuickAddText('get groceries at 9 pm', { now: FIXED_NOW });
  assert.equal(parsed.cleanTitle, 'get groceries');
  assert.equal(parsed.dueDate, '2026-12-11');
  assert.equal(parsed.dueTime, '21:00');
  assert.equal(parsed.reminderTime, '21:00');
  assert.ok(parsed.ranges.some((r) => r.kind === 'time' && r.text === 'at 9 pm'));
});

test('parseQuickAddText handles "get groceries at 9 pm get home before 1:30" -> Today 1:30 PM', () => {
  const parsed = parseQuickAddText('get groceries at 9 pm get home before 1:30', { now: FIXED_NOW });
  assert.equal(parsed.cleanTitle, 'get groceries get home');
  assert.equal(parsed.dueDate, '2026-12-11');
  assert.equal(parsed.dueTime, '13:30');
  assert.equal(parsed.reminderTime, '13:30');
});

test('parseQuickAddText handles "Buy milk tomorrow 9am" -> Tomorrow 09:00', () => {
  const parsed = parseQuickAddText('Buy milk tomorrow 9am', { now: FIXED_NOW });
  assert.equal(parsed.cleanTitle, 'Buy milk');
  assert.equal(parsed.dueDate, '2026-12-12');
  assert.equal(parsed.dueTime, '09:00');
  assert.equal(parsed.reminderTime, '09:00');
});

test('parseQuickAddText handles "Learn 5 phrases daily at 8pm" -> Daily repeat at 20:00', () => {
  const parsed = parseQuickAddText('Learn 5 phrases daily at 8pm', { now: FIXED_NOW });
  assert.equal(parsed.cleanTitle, 'Learn 5 phrases');
  assert.equal(parsed.repeat, 'daily');
  assert.equal(parsed.dueDate, '2026-12-11');
  assert.equal(parsed.dueTime, '20:00');
  assert.equal(parsed.reminderTime, '20:00');
});

test('parseQuickAddText handles #Getting Started, #Work, next week, and p1..p4', () => {
  const parsed = parseQuickAddText('Finish Q3 budget next week p1 #Work', { now: FIXED_NOW });
  assert.equal(parsed.cleanTitle, 'Finish Q3 budget');
  assert.equal(parsed.dueDate, '2026-12-14'); // Next Monday from Fri Dec 11
  assert.equal(parsed.priority, 'High');
  assert.equal(parsed.category, 'Work');

  const gs = parseQuickAddText('Read onboarding guide #Getting Started p2', { now: FIXED_NOW });
  assert.equal(gs.cleanTitle, 'Read onboarding guide');
  assert.equal(gs.category, 'Getting Started');
  assert.equal(gs.priority, 'Medium');
});

test('parseQuickAddText respects smartDateParsing=false setting', () => {
  const parsed = parseQuickAddText('Buy milk tomorrow 9am #Personal', {
    now: FIXED_NOW,
    smartDateParsing: false,
  });
  assert.equal(parsed.dueDate, null);
  assert.equal(parsed.dueTime, null);
  assert.equal(parsed.category, 'Personal');
  assert.equal(parsed.cleanTitle, 'Buy milk tomorrow 9am');
});

test('parseQuickAddText handles "yesterday", "in 30 min", "in 2 hours", "garri at 4pm", and bare date', () => {
  const yesterday = parseQuickAddText('Log yesterday receipts', { now: FIXED_NOW });
  assert.equal(yesterday.cleanTitle, 'Log receipts');
  assert.equal(yesterday.dueDate, '2026-12-10');

  const in30 = parseQuickAddText('Read book in 30 min', { now: FIXED_NOW });
  assert.equal(in30.cleanTitle, 'Read book');
  assert.equal(in30.dueDate, '2026-12-11');
  assert.equal(in30.dueTime, '10:30');
  assert.equal(in30.reminderTime, '10:30');

  const in2h = parseQuickAddText('Stretch in 2 hours', { now: FIXED_NOW });
  assert.equal(in2h.cleanTitle, 'Stretch');
  assert.equal(in2h.dueDate, '2026-12-11');
  assert.equal(in2h.dueTime, '12:00');

  const garri = parseQuickAddText('garri at 4pm', { now: FIXED_NOW });
  assert.equal(garri.cleanTitle, 'garri');
  assert.equal(garri.dueDate, '2026-12-11');
  assert.equal(garri.dueTime, '16:00');

  const fri = parseQuickAddText('Call mum Friday 10am', { now: FIXED_NOW });
  assert.equal(fri.cleanTitle, 'Call mum');
  assert.equal(fri.dueDate, '2026-12-18');
  assert.equal(fri.dueTime, '10:00');

  const bareDate = parseQuickAddText('tomorrow', { now: FIXED_NOW });
  assert.equal(bareDate.cleanTitle, '');
});

test('parseQuickAddText preserves leading title words when repeat/date token repeats at the end', () => {
  const yday = parseQuickAddText('yesterday task yesterday', { now: FIXED_NOW });
  assert.equal(yday.cleanTitle, 'yesterday task');
  assert.equal(yday.dueDate, '2026-12-10');

  const daily = parseQuickAddText('daily task daily 8pm', { now: FIXED_NOW });
  assert.equal(daily.cleanTitle, 'daily task');
  assert.equal(daily.repeat, 'daily');
  assert.equal(daily.dueTime, '20:00');
  assert.equal(daily.dueDate, '2026-12-11');
});

