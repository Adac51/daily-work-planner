import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_TASKS_PAGE_SIZE, getMonthQueryRange, parseTaskQueryParams } from './taskQuery';

test('parseTaskQueryParams defaults to today view and page size 20', () => {
  const params = new URLSearchParams();
  const parsed = parseTaskQueryParams(params);
  assert.equal(parsed.view, 'today');
  assert.equal(parsed.page, 1);
  assert.equal(parsed.pageSize, ALL_TASKS_PAGE_SIZE);
  assert.equal(parsed.sortBy, 'dueDate');
  assert.equal(parsed.category, null);
  assert.equal(parsed.priority, null);
  assert.equal(parsed.doneFilter, 'all');
  assert.equal(parsed.searchPattern, null);
});

test('parseTaskQueryParams clamps invalid pages, limits, and views safely', () => {
  const params = new URLSearchParams({
    view: 'unknown',
    page: '-5',
    limit: '500',
    clientDate: '2026-12-10',
    sortBy: 'priority',
    category: 'Work',
    priority: 'High',
    doneFilter: 'not_done',
  });
  const parsed = parseTaskQueryParams(params);
  assert.equal(parsed.view, 'today');
  assert.equal(parsed.page, 1);
  assert.equal(parsed.pageSize, 100);
  assert.equal(parsed.clientDate, '2026-12-10');
  assert.equal(parsed.yesterdayCutoffIso, '2026-12-09T00:00:00.000Z');
  assert.equal(parsed.sortBy, 'priority');
  assert.equal(parsed.category, 'Work');
  assert.equal(parsed.priority, 'High');
  assert.equal(parsed.doneFilter, 'not_done');
});

test('parseTaskQueryParams escapes LIKE wildcards in search input', () => {
  const params = new URLSearchParams({
    view: 'all',
    search: '  100%_real\\test  ',
  });
  const parsed = parseTaskQueryParams(params);
  assert.equal(parsed.view, 'all');
  assert.equal(parsed.searchPattern, '%100\\%\\_real\\\\test%');
});

test('getMonthQueryRange covers the full 6-week calendar grid for December 2026', () => {
  const range = getMonthQueryRange(2026, 11);
  assert.equal(range.startDate, '2026-11-29');
  assert.equal(range.endDate, '2027-01-09');
});
