import test from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '../types/task';
import {
  ALARM_REPEAT_INTERVAL_MS,
  ALARM_TONE_PULSES,
  buildReminderKey,
  findNewReminderKeys,
  getSnoozeTargetTimestamp,
  isAlarmLoopActive,
  isReminderActive,
  playAlarmCycle,
  shouldTickNow,
  startAlarmLoop,
  stopAlarmLoop,
  unlockReminderAudio,
  type AudioContextLike,
} from './sound';

function createFakeAudioContext(initialState: string = 'running') {
  const oscillators: Array<{
    type: string;
    frequency: number;
    startedAt: number | undefined;
    stoppedAt: number | undefined;
    stoppedImmediately: boolean;
    disconnected: boolean;
  }> = [];
  const gains: Array<{
    cancelled: boolean;
    disconnected: boolean;
  }> = [];
  let resumeCalls = 0;
  let silentBufferPlays = 0;

  const ctx: AudioContextLike = {
    state: initialState,
    currentTime: 10,
    destination: { kind: 'destination' },
    async resume() {
      resumeCalls += 1;
      ctx.state = 'running';
    },
    createBuffer() {
      return { silent: true };
    },
    createBufferSource() {
      return {
        buffer: null,
        connect() {},
        start() {
          silentBufferPlays += 1;
        },
      };
    },
    createOscillator() {
      const record = {
        type: 'sine',
        frequency: 0,
        startedAt: undefined as number | undefined,
        stoppedAt: undefined as number | undefined,
        stoppedImmediately: false,
        disconnected: false,
      };
      oscillators.push(record);
      return {
        get type() {
          return record.type as OscillatorType;
        },
        set type(val: OscillatorType) {
          record.type = val;
        },
        frequency: {
          setValueAtTime(value: number) {
            record.frequency = value;
          },
        },
        connect() {},
        start(when?: number) {
          record.startedAt = when;
        },
        stop(when?: number) {
          if (when === 0) {
            record.stoppedImmediately = true;
          } else {
            record.stoppedAt = when;
          }
        },
        disconnect() {
          record.disconnected = true;
        },
      };
    },
    createGain() {
      const g = { cancelled: false, disconnected: false };
      gains.push(g);
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
          cancelScheduledValues() {
            g.cancelled = true;
          },
        },
        connect() {},
        disconnect() {
          g.disconnected = true;
        },
      };
    },
  };

  return {
    ctx,
    oscillators,
    gains,
    getResumeCalls: () => resumeCalls,
    getSilentBufferPlays: () => silentBufferPlays,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id ?? 't-1',
    title: overrides.title ?? 'Alarm task',
    notes: '',
    dueDate: overrides.dueDate !== undefined ? overrides.dueDate : '2026-12-09',
    dueTime: overrides.dueTime !== undefined ? overrides.dueTime : null,
    reminderTime: overrides.reminderTime !== undefined ? overrides.reminderTime : '14:00',
    repeat: 'none',
    isFocus: false,
    recurrenceSpawned: false,
    priority: 'Medium',
    category: 'Work',
    status: overrides.status ?? 'todo',
    subtasks: [],
    photoKey: null,
    photoMime: null,
    photoUrl: null,
    createdAt: '2026-12-09T08:00:00.000Z',
    updatedAt: '2026-12-09T08:00:00.000Z',
  };
}

test('buildReminderKey and findNewReminderKeys detect new reminders even when earlier ones are tracked', () => {
  const existing = new Set<string>([
    buildReminderKey({ id: 't1', dueDate: '2026-12-09', reminderTime: '14:00' }),
  ]);

  const dueTasks = [
    { id: 't1', dueDate: '2026-12-09', reminderTime: '14:00' },
    { id: 't2', dueDate: '2026-12-09', reminderTime: '14:25' },
  ];

  assert.deepEqual(findNewReminderKeys(dueTasks, existing), ['t2:2026-12-09:14:25']);
});

test('playAlarmCycle plays soft sine Apple Reminders tri-tone chime (Bb5 -> D6 -> F6) with 3-second repeat interval', async () => {
  assert.equal(ALARM_REPEAT_INTERVAL_MS, 3000);
  assert.equal(ALARM_TONE_PULSES.length, 3);
  assert.ok(ALARM_TONE_PULSES.every((p) => p.waveType === 'sine'));

  const { ctx, oscillators, getResumeCalls } = createFakeAudioContext('suspended');
  const played = await playAlarmCycle(ctx);

  assert.equal(played, true);
  assert.equal(getResumeCalls(), 1);
  // Each of the 3 tri-tone notes schedules a sine fundamental + soft 2x sine bell overtone
  assert.equal(oscillators.length, 6);
  assert.ok(oscillators.every((o) => o.type === 'sine'));
  assert.deepEqual(
    [oscillators[0].frequency, oscillators[2].frequency, oscillators[4].frequency],
    [932.33, 1174.66, 1396.91]
  );
  stopAlarmLoop(ctx);
});

test('unlockReminderAudio resumes suspended context and plays mobile silent unlock buffer', () => {
  const { ctx, getResumeCalls, getSilentBufferPlays } = createFakeAudioContext('suspended');
  unlockReminderAudio(ctx);
  assert.equal(getResumeCalls(), 1);
  assert.equal(getSilentBufferPlays(), 1);
});

test('startAlarmLoop repeats every interval and stopAlarmLoop silences active oscillators immediately', async () => {
  const { ctx, oscillators, gains } = createFakeAudioContext('running');
  let cycles = 0;

  stopAlarmLoop(ctx);
  startAlarmLoop(() => {
    cycles += 1;
  }, ctx, 40);

  assert.equal(isAlarmLoopActive(), true);
  await new Promise((resolve) => setTimeout(resolve, 115));

  assert.ok(cycles >= 2, `Expected at least 2 tri-tone cycles, got ${cycles}`);
  assert.ok(oscillators.length >= 12);

  stopAlarmLoop(ctx);
  assert.equal(isAlarmLoopActive(), false);
  assert.ok(oscillators.every((o) => o.stoppedImmediately && o.disconnected));
  assert.ok(gains.every((g) => g.cancelled && g.disconnected));

  const countRightAfterStop = oscillators.length;
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(oscillators.length, countRightAfterStop);
});

test('isReminderActive respects dismissedKeys and 5-minute snoozedUntilByKey', () => {
  const task = makeTask({ id: 't-alarm', dueDate: '2026-12-09', reminderTime: '14:35' });
  const key = buildReminderKey(task);
  const at1435 = new Date(2026, 11, 9, 14, 35, 10);
  const at1439 = new Date(2026, 11, 9, 14, 39, 59);
  const at1440 = new Date(2026, 11, 9, 14, 40, 10);

  assert.equal(isReminderActive(task, at1435, {}, {}), true);
  assert.equal(isReminderActive(task, at1435, { [key]: true }, {}), false);

  const snoozeTarget = getSnoozeTargetTimestamp(at1435.getTime());
  assert.equal(snoozeTarget - at1435.getTime(), 5 * 60 * 1000);
  assert.equal(isReminderActive(task, at1439, {}, { [key]: snoozeTarget }), false);
  assert.equal(isReminderActive(task, at1440, {}, { [key]: snoozeTarget }), true);
});

test('shouldTickNow triggers on minute change or exact snooze expiration boundary', () => {
  const prev = new Date(2026, 11, 9, 14, 40, 20);
  const sameMinBeforeSnooze = new Date(2026, 11, 9, 14, 40, 25);
  const sameMinAtSnooze = new Date(2026, 11, 9, 14, 40, 30);
  const nextMin = new Date(2026, 11, 9, 14, 41, 0);

  const snoozes = { k1: sameMinAtSnooze.getTime() };

  assert.equal(shouldTickNow(prev, sameMinBeforeSnooze, snoozes), false);
  assert.equal(shouldTickNow(prev, sameMinAtSnooze, snoozes), true);
  assert.equal(shouldTickNow(prev, nextMin, {}), true);
});
