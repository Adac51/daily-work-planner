import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_USER_SETTINGS,
  formatDatabaseWriteError,
  getViewLayoutKey,
  normalizeUserSettings,
  resolveEffectiveDarkMode,
  resolveViewLayout,
  SAVE_ERROR_MESSAGE,
} from './syncErrors';

test('normalizeUserSettings returns clean defaults when account lacks settings', () => {
  const result = normalizeUserSettings(undefined);
  assert.equal(result.themeMode, DEFAULT_USER_SETTINGS.themeMode);
  assert.equal(result.themePalette, 'daily');
  assert.equal(result.darkMode, false);
  assert.equal(result.soundEnabled, true);
  assert.equal(result.sortBy, 'dueDate');
  assert.equal(result.preferences.autoReminders, 'at_time');
  assert.equal(result.preferences.smartDateParsing, true);
});

test('normalizeUserSettings handles camelCase and snake_case Netlify DB rows cleanly', () => {
  const fromSnake = normalizeUserSettings({
    theme_mode: 'dark',
    theme_palette: 'blueberry',
    dark_mode: true,
    sound_enabled: false,
    sort_by: 'priority',
    preferences: {
      autoReminders: 'none',
      desktopNotifications: false,
      dailyDigestEmail: true,
    },
  });

  assert.equal(fromSnake.themeMode, 'dark');
  assert.equal(fromSnake.themePalette, 'blueberry');
  assert.equal(fromSnake.darkMode, true);
  assert.equal(fromSnake.soundEnabled, false);
  assert.equal(fromSnake.sortBy, 'priority');
  assert.equal(fromSnake.preferences.autoReminders, 'none');
  assert.equal(fromSnake.preferences.desktopNotifications, false);
  assert.equal(fromSnake.preferences.dailyDigestEmail, true);
});

test('resolveEffectiveDarkMode honors light, dark, and system modes', () => {
  assert.equal(resolveEffectiveDarkMode('light', true), false);
  assert.equal(resolveEffectiveDarkMode('dark', false), true);
  assert.equal(resolveEffectiveDarkMode('system', true), true);
  assert.equal(resolveEffectiveDarkMode('system', false), false);
});

test('formatDatabaseWriteError maps network failures to exact retry message', () => {
  assert.equal(formatDatabaseWriteError(new Error('Failed to fetch')), SAVE_ERROR_MESSAGE);
  assert.equal(formatDatabaseWriteError(new Error('Task title is required.')), 'Task title is required.');
});

test('getViewLayoutKey and resolveViewLayout persist per-view and per-project layout choices', () => {
  assert.equal(getViewLayoutKey('inbox', 'All'), 'inbox');
  assert.equal(getViewLayoutKey('inbox', 'Work'), 'inbox');
  assert.equal(getViewLayoutKey('today', 'All'), 'today');
  assert.equal(getViewLayoutKey('all', 'All'), 'all');
  assert.equal(getViewLayoutKey('all', 'Work'), 'project:Work');

  const normalized = normalizeUserSettings({
    preferences: {
      viewLayouts: {
        inbox: 'board',
        today: 'calendar',
        'project:Work': 'board',
        invalidKey: 'grid',
      },
    },
  });

  assert.deepEqual(normalized.preferences.viewLayouts, {
    inbox: 'board',
    today: 'calendar',
    'project:Work': 'board',
  });
  assert.equal(resolveViewLayout(normalized.preferences, 'inbox', 'All'), 'board');
  assert.equal(resolveViewLayout(normalized.preferences, 'today', 'All'), 'calendar');
  assert.equal(resolveViewLayout(normalized.preferences, 'all', 'Work'), 'board');
  assert.equal(resolveViewLayout(normalized.preferences, 'upcoming', 'All'), 'list');
  assert.equal(resolveViewLayout(normalized.preferences, 'completed', 'All'), 'list');
});

