import type { Task } from '../types/task';
import { getLocalDateString, getLocalTimeString, isReminderDue } from './tasks';

export const ALARM_REPEAT_INTERVAL_MS = 3000;
export const SNOOZE_DURATION_MS = 5 * 60 * 1000;

export interface AlarmPulse {
  frequency: number;
  startOffsetSec: number;
  durationSec: number;
  peakGain: number;
  waveType: OscillatorType;
  harmonicGain?: number;
}

// Apple Reminders style soft ascending tri-tone chime (Bb5 -> D6 -> F6, "ding-ding-ding")
export const ALARM_TONE_PULSES: readonly AlarmPulse[] = [
  {
    frequency: 932.33, // Bb5
    startOffsetSec: 0.0,
    durationSec: 0.42,
    peakGain: 0.28,
    waveType: 'sine',
    harmonicGain: 0.06,
  },
  {
    frequency: 1174.66, // D6
    startOffsetSec: 0.16,
    durationSec: 0.42,
    peakGain: 0.28,
    waveType: 'sine',
    harmonicGain: 0.06,
  },
  {
    frequency: 1396.91, // F6
    startOffsetSec: 0.32,
    durationSec: 0.72,
    peakGain: 0.32,
    waveType: 'sine',
    harmonicGain: 0.07,
  },
];

export function buildReminderKey(
  task: Pick<Task, 'id' | 'dueDate' | 'reminderTime'>
): string {
  return `${task.id}:${task.dueDate ?? ''}:${task.reminderTime ?? ''}`;
}

export function findNewReminderKeys(
  dueTasks: Array<Pick<Task, 'id' | 'dueDate' | 'reminderTime'>>,
  alreadyNotifiedKeys: ReadonlySet<string>
): string[] {
  const newKeys: string[] = [];
  for (const task of dueTasks) {
    const key = buildReminderKey(task);
    if (!alreadyNotifiedKeys.has(key)) {
      newKeys.push(key);
    }
  }
  return newKeys;
}

export function isReminderActive(
  task: Task,
  now: Date,
  dismissedKeys: Readonly<Record<string, boolean>>,
  snoozedUntilByKey: Readonly<Record<string, number>>
): boolean {
  if (!isReminderDue(task, now)) return false;
  const key = buildReminderKey(task);
  if (dismissedKeys[key]) return false;
  const snoozedUntil = snoozedUntilByKey[key];
  if (typeof snoozedUntil === 'number' && now.getTime() < snoozedUntil) {
    return false;
  }
  return true;
}

export function getSnoozeTargetTimestamp(
  nowMs: number,
  durationMs: number = SNOOZE_DURATION_MS
): number {
  return nowMs + durationMs;
}

export function shouldTickNow(
  prev: Date,
  next: Date,
  snoozedUntilByKey: Readonly<Record<string, number>>
): boolean {
  if (
    getLocalTimeString(prev) !== getLocalTimeString(next) ||
    getLocalDateString(prev) !== getLocalDateString(next)
  ) {
    return true;
  }
  const prevMs = prev.getTime();
  const nextMs = next.getTime();
  for (const targetMs of Object.values(snoozedUntilByKey)) {
    if (prevMs < targetMs && nextMs >= targetMs) {
      return true;
    }
  }
  return false;
}

export interface OscillatorNodeLike {
  type: OscillatorType;
  frequency: { setValueAtTime: (value: number, startTime: number) => void };
  connect: (node: unknown) => void;
  start: (when?: number) => void;
  stop: (when?: number) => void;
  disconnect?: () => void;
  onended?: (() => void) | null;
}

export interface GainNodeLike {
  gain: {
    setValueAtTime: (value: number, startTime: number) => void;
    linearRampToValueAtTime: (value: number, endTime: number) => void;
    exponentialRampToValueAtTime: (value: number, endTime: number) => void;
    cancelScheduledValues?: (cancelTime: number) => void;
  };
  connect: (node: unknown) => void;
  disconnect?: () => void;
}

export interface AudioContextLike {
  state: string;
  currentTime: number;
  destination: unknown;
  resume: () => Promise<void>;
  createOscillator: () => OscillatorNodeLike;
  createGain: () => GainNodeLike;
  createBuffer?: (numOfChannels: number, length: number, sampleRate: number) => unknown;
  createBufferSource?: () => {
    buffer: unknown;
    connect: (node: unknown) => void;
    start: (when?: number) => void;
  };
}

let sharedAudioContext: AudioContextLike | null = null;
let hasUnlockedSilentBuffer = false;

let alarmIntervalId: ReturnType<typeof setInterval> | null = null;
let alarmLoopRunning = false;
let alarmEpoch = 0;

const activeOscillators = new Set<OscillatorNodeLike>();
const activeGains = new Set<GainNodeLike>();

function getAudioContextConstructor(): (new () => AudioContextLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function getSharedAudioContext(): AudioContextLike | null {
  if (sharedAudioContext) return sharedAudioContext;
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  try {
    sharedAudioContext = new Ctor();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

export function resumeExistingAudioContext(): void {
  if (!sharedAudioContext) return;
  if (sharedAudioContext.state === 'suspended' || sharedAudioContext.state === 'interrupted') {
    sharedAudioContext.resume().catch(() => {});
  }
}

export function unlockReminderAudio(ctxOverride?: AudioContextLike | null): void {
  const ctx = ctxOverride ?? getSharedAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
    ctx.resume().catch(() => {});
  }

  // Play a 1-sample silent buffer inside user gesture so iOS Safari / mobile browsers unlock hardware audio
  if (
    (!hasUnlockedSilentBuffer || ctx.state !== 'running') &&
    typeof ctx.createBuffer === 'function' &&
    typeof ctx.createBufferSource === 'function'
  ) {
    try {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      if (ctx.state === 'running') {
        hasUnlockedSilentBuffer = true;
      }
    } catch {
      // Ignore silent buffer unlock errors
    }
  }
}

function stopActiveAlarmNodes(ctx?: AudioContextLike | null): void {
  const nowTime = ctx?.currentTime ?? 0;
  for (const gain of activeGains) {
    try {
      gain.gain.cancelScheduledValues?.(nowTime);
      gain.gain.setValueAtTime(0, nowTime);
      gain.disconnect?.();
    } catch {
      // ignore disconnect errors
    }
  }
  activeGains.clear();

  for (const osc of activeOscillators) {
    try {
      osc.stop(0);
    } catch {
      // ignore if already stopped
    }
    try {
      osc.disconnect?.();
    } catch {
      // ignore disconnect errors
    }
  }
  activeOscillators.clear();
}

function scheduleToneVoice(
  ctx: AudioContextLike,
  waveType: OscillatorType,
  frequency: number,
  startTime: number,
  peakGain: number,
  durationSec: number
): void {
  const attackEnd = startTime + 0.01;
  const stopTime = startTime + durationSec;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = waveType;
  osc.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

  osc.connect(gain);
  gain.connect(ctx.destination);

  activeOscillators.add(osc);
  activeGains.add(gain);
  osc.onended = () => {
    activeOscillators.delete(osc);
    activeGains.delete(gain);
  };

  osc.start(startTime);
  osc.stop(stopTime + 0.02);
}

export async function playAlarmCycle(
  ctxOverride?: AudioContextLike | null,
  pulses: readonly AlarmPulse[] = ALARM_TONE_PULSES,
  expectedEpoch?: number
): Promise<boolean> {
  const ctx = ctxOverride ?? getSharedAudioContext();
  if (!ctx) return false;

  if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }

  if (expectedEpoch !== undefined && expectedEpoch !== alarmEpoch) {
    return false;
  }

  if (ctx.state !== 'running') {
    return false;
  }

  try {
    const baseTime = ctx.currentTime;
    for (const pulse of pulses) {
      const startTime = baseTime + pulse.startOffsetSec;
      scheduleToneVoice(
        ctx,
        pulse.waveType,
        pulse.frequency,
        startTime,
        pulse.peakGain,
        pulse.durationSec
      );
      if (pulse.harmonicGain && pulse.harmonicGain > 0) {
        scheduleToneVoice(
          ctx,
          'sine',
          pulse.frequency * 2,
          startTime,
          pulse.harmonicGain,
          Math.min(0.18, pulse.durationSec * 0.45)
        );
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function startAlarmLoop(
  onCyclePlayed?: () => void,
  ctxOverride?: AudioContextLike | null,
  intervalMs: number = ALARM_REPEAT_INTERVAL_MS
): void {
  if (alarmLoopRunning) return;

  alarmLoopRunning = true;
  const epoch = alarmEpoch;

  const triggerOnce = () => {
    if (!alarmLoopRunning || epoch !== alarmEpoch) return;
    playAlarmCycle(ctxOverride, ALARM_TONE_PULSES, epoch).then((played) => {
      if (played && alarmLoopRunning && epoch === alarmEpoch) {
        onCyclePlayed?.();
      }
    });
  };

  triggerOnce();
  alarmIntervalId = setInterval(triggerOnce, intervalMs);
}

export function stopAlarmLoop(ctxOverride?: AudioContextLike | null): void {
  alarmEpoch += 1;
  alarmLoopRunning = false;
  if (alarmIntervalId !== null) {
    clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  stopActiveAlarmNodes(ctxOverride ?? sharedAudioContext);
}

export function isAlarmLoopActive(): boolean {
  return alarmLoopRunning;
}
