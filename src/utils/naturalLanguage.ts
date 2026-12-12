import type { Category, Priority, RepeatRule } from '../types/task';
import { getLocalDateString } from './tasks';

export type QuickAddTokenKind = 'date' | 'time' | 'repeat' | 'project' | 'priority';

export interface QuickAddHighlightRange {
  start: number;
  end: number;
  kind: QuickAddTokenKind;
  text: string;
}

export interface ParsedQuickAdd {
  cleanTitle: string;
  dueDate: string | null;
  dueTime: string | null;
  reminderTime: string | null;
  repeat: RepeatRule;
  category: Category;
  priority: Priority;
  durationMinutes: number | null;
  ranges: QuickAddHighlightRange[];
  matchedAnyDateOrTime: boolean;
}

export interface QuickAddOptions {
  defaultDate?: string | null;
  defaultCategory?: Category;
  smartDateParsing?: boolean;
  autoReminderAtTime?: boolean;
  now?: Date;
}

const WEEKDAY_NAMES: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const MONTH_NAMES: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, 12, 0, 0, 0);
  return next;
}

function getNextWeekday(base: Date, targetWeekday: number): Date {
  const current = base.getDay();
  let delta = (targetWeekday - current + 7) % 7;
  if (delta === 0) delta = 7;
  return addDays(base, delta);
}

function getNextMonday(base: Date): Date {
  const current = base.getDay();
  const delta = current === 0 ? 1 : 8 - current;
  return addDays(base, delta);
}

function to24HourTime(hourRaw: number, minuteRaw: number, meridiem?: string): string | null {
  if (!Number.isFinite(hourRaw) || !Number.isFinite(minuteRaw)) return null;
  if (minuteRaw < 0 || minuteRaw > 59) return null;

  let hour = hourRaw;
  if (meridiem) {
    const m = meridiem.toLowerCase();
    if (hour < 1 || hour > 12) return null;
    if (m === 'am') {
      hour = hour === 12 ? 0 : hour;
    } else if (m === 'pm') {
      hour = hour === 12 ? 12 : hour + 12;
    }
  } else {
    if (hour < 0 || hour > 23) return null;
    // Heuristic for casual 12-hour input like "before 1:30" or "at 3:00" without AM/PM:
    // treat 1..6 as afternoon/evening (13..18)
    if (hour >= 1 && hour <= 6) {
      hour += 12;
    }
  }
  return `${String(hour).padStart(2, '0')}:${String(minuteRaw).padStart(2, '0')}`;
}

function overlapsExisting(ranges: readonly QuickAddHighlightRange[], start: number, end: number): boolean {
  return ranges.some((r) => start < r.end && end > r.start);
}

function buildCleanTitle(input: string, ranges: readonly QuickAddHighlightRange[]): string {
  if (ranges.length === 0) return input.trim();
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  let cursor = 0;
  const parts: string[] = [];
  for (const r of sorted) {
    if (r.start > cursor) {
      parts.push(input.slice(cursor, r.start));
    }
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < input.length) {
    parts.push(input.slice(cursor));
  }
  return parts
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,.\-:\s]+|[,.\-:\s]+$/g, '')
    .trim();
}

export function parseQuickAddText(rawInput: string, options: QuickAddOptions = {}): ParsedQuickAdd {
  const now = options.now ?? new Date();
  const smartDateParsing = options.smartDateParsing ?? true;
  const autoReminderAtTime = options.autoReminderAtTime ?? true;

  let dueDate: string | null = options.defaultDate ?? null;
  let dueTime: string | null = null;
  let repeat: RepeatRule = 'none';
  let category: Category = options.defaultCategory ?? 'Inbox';
  let priority: Priority = 'None';
  const durationMinutes: number | null = null;
  let matchedDate = false;
  let matchedTime = false;

  const ranges: QuickAddHighlightRange[] = [];

  // 1. Project tags: #Getting Started, #Work, #School, #Personal, #Errand, #Inbox (last match wins)
  const projectRegex = /(^|\s)(#(?:getting\s+started|gettingstarted|work|school|personal|errand|inbox))(?=\s|$|[,.!?])/gi;
  let match: RegExpExecArray | null;
  let lastProjectRange: QuickAddHighlightRange | null = null;
  let lastProjectCategory: Category | null = null;
  while ((match = projectRegex.exec(rawInput)) !== null) {
    const tokenStart = match.index + match[1].length;
    const tokenText = match[2];
    const tokenEnd = tokenStart + tokenText.length;
    const normalized = tokenText.slice(1).toLowerCase().replace(/\s+/g, '');
    let nextCat: Category | null = null;
    if (normalized === 'gettingstarted') nextCat = 'Getting Started';
    else if (normalized === 'work') nextCat = 'Work';
    else if (normalized === 'school') nextCat = 'School';
    else if (normalized === 'personal') nextCat = 'Personal';
    else if (normalized === 'errand') nextCat = 'Errand';
    else if (normalized === 'inbox') nextCat = 'Inbox';
    if (nextCat) {
      lastProjectCategory = nextCat;
      lastProjectRange = { start: tokenStart, end: tokenEnd, kind: 'project', text: tokenText };
    }
  }
  if (lastProjectRange && lastProjectCategory) {
    category = lastProjectCategory;
    ranges.push(lastProjectRange);
  }

  // 2. Priority tokens: p1..p4 (last match wins)
  const priorityRegex = /(^|\s)(p[1-4])(?=\s|$|[,.!?])/gi;
  let lastPriorityRange: QuickAddHighlightRange | null = null;
  let lastPriorityValue: Priority | null = null;
  while ((match = priorityRegex.exec(rawInput)) !== null) {
    const tokenStart = match.index + match[1].length;
    const tokenText = match[2];
    const tokenEnd = tokenStart + tokenText.length;
    if (overlapsExisting(ranges, tokenStart, tokenEnd)) continue;
    const lower = tokenText.toLowerCase();
    lastPriorityValue =
      lower === 'p1' ? 'High' : lower === 'p2' ? 'Medium' : lower === 'p3' ? 'Low' : 'None';
    lastPriorityRange = { start: tokenStart, end: tokenEnd, kind: 'priority', text: tokenText };
  }
  if (lastPriorityRange && lastPriorityValue) {
    priority = lastPriorityValue;
    ranges.push(lastPriorityRange);
  }

  if (smartDateParsing) {
    // 3. Repeat keywords: daily, every day, everyday, weekly, every week (only strip single active trailing match)
    const repeatRegex = /\b(every\s+day|everyday|daily|every\s+week|weekly)\b/gi;
    let lastRepeatRange: QuickAddHighlightRange | null = null;
    let lastRepeatRule: RepeatRule | null = null;
    while ((match = repeatRegex.exec(rawInput)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlapsExisting(ranges, start, end)) continue;
      const lower = match[1].toLowerCase().replace(/\s+/g, '');
      lastRepeatRule = lower === 'weekly' || lower === 'everyweek' ? 'weekly' : 'daily';
      lastRepeatRange = { start, end, kind: 'repeat', text: match[0] };
    }
    if (lastRepeatRange && lastRepeatRule) {
      repeat = lastRepeatRule;
      if (!matchedDate && !dueDate) {
        dueDate = getLocalDateString(now);
      }
      ranges.push(lastRepeatRange);
    }

    // 4. Relative & named dates: yesterday, today, tomorrow, next week, this weekend, weekdays, Month Day
    // Only strip the single active (trailing) date match so titles like "yesterday task yesterday" keep "yesterday task".
    const dateRegex =
      /\b(yesterday|yday|today|tod|tomorrow|tmrw|tom|next\s+week|this\s+weekend|(?:next\s+)?(?:monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2})\b/gi;
    let lastDateRange: QuickAddHighlightRange | null = null;
    let lastResolvedDate: Date | null = null;
    while ((match = dateRegex.exec(rawInput)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlapsExisting(ranges, start, end)) continue;
      const token = match[1].toLowerCase().replace(/\s+/g, ' ').trim();
      let resolved: Date | null = null;
      if (token === 'yesterday' || token === 'yday') {
        resolved = addDays(now, -1);
      } else if (token === 'today' || token === 'tod') {
        resolved = now;
      } else if (token === 'tomorrow' || token === 'tmrw' || token === 'tom') {
        resolved = addDays(now, 1);
      } else if (token === 'next week') {
        resolved = getNextMonday(now);
      } else if (token === 'this weekend') {
        resolved = getNextWeekday(now, 6);
      } else {
        const cleanWeekday = token.replace(/^next\s+/, '');
        if (cleanWeekday in WEEKDAY_NAMES) {
          resolved = getNextWeekday(now, WEEKDAY_NAMES[cleanWeekday]);
        } else {
          const monthDayMatch = token.match(/^([a-z]+)\s+(\d{1,2})$/);
          if (monthDayMatch && monthDayMatch[1] in MONTH_NAMES) {
            const monthIdx = MONTH_NAMES[monthDayMatch[1]];
            const dayNum = Number(monthDayMatch[2]);
            if (dayNum >= 1 && dayNum <= 31) {
              let candidate = new Date(now.getFullYear(), monthIdx, dayNum, 12, 0, 0);
              if (getLocalDateString(candidate) < getLocalDateString(now)) {
                candidate = new Date(now.getFullYear() + 1, monthIdx, dayNum, 12, 0, 0);
              }
              resolved = candidate;
            }
          }
        }
      }

      if (resolved) {
        lastResolvedDate = resolved;
        lastDateRange = { start, end, kind: 'date', text: match[0] };
      }
    }
    if (lastDateRange && lastResolvedDate) {
      dueDate = getLocalDateString(lastResolvedDate);
      matchedDate = true;
      ranges.push(lastDateRange);
    }

    // 4b. Relative offsets: "in 30 min", "in 45 mins", "in 2 hours", "in 1 hr" (only strip single active match)
    const relativeTimeRegex = /\bin\s+(\d{1,3})\s*(minutes?|mins?|min|hours?|hrs?|hr)\b/gi;
    let lastRelativeRange: QuickAddHighlightRange | null = null;
    let lastRelativeTarget: Date | null = null;
    while ((match = relativeTimeRegex.exec(rawInput)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlapsExisting(ranges, start, end)) continue;
      const amount = Number(match[1]);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1440) continue;
      const unit = match[2].toLowerCase();
      const offsetMinutes = unit.startsWith('h') ? amount * 60 : amount;
      lastRelativeTarget = new Date(now.getTime() + offsetMinutes * 60_000);
      lastRelativeRange = { start, end, kind: 'time', text: match[0] };
    }
    if (lastRelativeRange && lastRelativeTarget) {
      const targetTime = `${String(lastRelativeTarget.getHours()).padStart(2, '0')}:${String(
        lastRelativeTarget.getMinutes()
      ).padStart(2, '0')}`;
      if (!matchedDate) {
        dueDate = getLocalDateString(lastRelativeTarget);
        matchedDate = true;
      }
      dueTime = targetTime;
      matchedTime = true;
      ranges.push(lastRelativeRange);
    }

    // 5. Time expressions: "at 9 pm", "before 1:30", "9am", "8:30 pm", "by 14:00"
    // Note: if multiple time phrases exist (e.g. "get groceries at 9 pm get home before 1:30"),
    // the LAST explicit time phrase wins as the task's due/reminder time.
    const timeRegex =
      /(?:\b(?:at|before|by|around)\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(?:at|before|by|around)\s+(\d{1,2}):(\d{2})\b/gi;
    while ((match = timeRegex.exec(rawInput)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlapsExisting(ranges, start, end)) continue;

      let parsedTime: string | null = null;
      if (match[1] !== undefined) {
        const hr = Number(match[1]);
        const min = match[2] !== undefined ? Number(match[2]) : 0;
        parsedTime = to24HourTime(hr, min, match[3]);
      } else if (match[4] !== undefined && match[5] !== undefined) {
        const hr = Number(match[4]);
        const min = Number(match[5]);
        parsedTime = to24HourTime(hr, min, undefined);
      }

      if (parsedTime) {
        dueTime = parsedTime;
        matchedTime = true;
        ranges.push({ start, end, kind: 'time', text: match[0] });
      }
    }
  }

  // If user specified a time without an explicit date, default to today
  if (matchedTime && !matchedDate && !dueDate) {
    dueDate = getLocalDateString(now);
  }

  const reminderTime = dueTime && autoReminderAtTime ? dueTime : null;
  const cleanTitle = buildCleanTitle(rawInput, ranges);

  return {
    cleanTitle,
    dueDate,
    dueTime,
    reminderTime,
    repeat,
    category,
    priority,
    durationMinutes,
    ranges: [...ranges].sort((a, b) => a.start - b.start),
    matchedAnyDateOrTime: matchedDate || matchedTime || repeat !== 'none',
  };
}
