import type { Task } from '../types/task.ts';

export interface GoogleCalendarEventResource {
  id?: string;
  status?: string;
  etag?: string;
  summary?: string;
  description?: string;
  start?: {
    date?: string;
    dateTime?: string;
    timeZone?: string;
  };
  end?: {
    date?: string;
    dateTime?: string;
    timeZone?: string;
  };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

export interface MappedGoogleEventPatch {
  title: string;
  notes: string;
  dueDate: string | null;
  dueTime: string | null;
  durationMinutes: number | null;
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function formatDateAndTimeInZone(
  isoString: string,
  timeZone: string
): { date: string; time: string } | null {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return null;

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(parsed);

    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    let hour = get('hour');
    const minute = get('minute');
    if (hour === '24') hour = '00';
    if (!year || !month || !day || !hour || !minute) return null;
    return {
      date: `${year}-${month}-${day}`,
      time: `${hour}:${minute}`,
    };
  } catch {
    const iso = parsed.toISOString();
    return {
      date: iso.slice(0, 10),
      time: iso.slice(11, 16),
    };
  }
}

export function googleEventToTaskPatch(
  event: GoogleCalendarEventResource,
  calendarTimeZone = 'UTC'
): MappedGoogleEventPatch {
  const title = (event.summary || '').trim().slice(0, 300) || 'Untitled Calendar Event';
  const notes = (event.description || '').trim().slice(0, 4000);

  if (event.start?.date && /^\d{4}-\d{2}-\d{2}$/.test(event.start.date)) {
    return {
      title,
      notes,
      dueDate: event.start.date,
      dueTime: null,
      durationMinutes: null,
    };
  }

  if (event.start?.dateTime) {
    const zone = event.start.timeZone || calendarTimeZone || 'UTC';
    const startFormatted = formatDateAndTimeInZone(event.start.dateTime, zone);
    let durationMinutes: number | null = null;
    if (event.end?.dateTime) {
      const startMs = Date.parse(event.start.dateTime);
      const endMs = Date.parse(event.end.dateTime);
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        const mins = Math.round((endMs - startMs) / 60000);
        if (mins > 0 && mins <= 1440) {
          durationMinutes = mins;
        }
      }
    }
    if (startFormatted) {
      return {
        title,
        notes,
        dueDate: startFormatted.date,
        dueTime: startFormatted.time,
        durationMinutes,
      };
    }
  }

  return {
    title,
    notes,
    dueDate: null,
    dueTime: null,
    durationMinutes: null,
  };
}

export function computeTaskCalendarSyncHash(input: {
  title: string;
  notes: string;
  dueDate: string | null;
  dueTime: string | null;
  durationMinutes?: number | null;
  status?: string;
}): string {
  return JSON.stringify([
    input.title.trim(),
    input.notes.trim(),
    input.dueDate ?? null,
    input.dueTime ?? null,
    input.durationMinutes ?? null,
    input.status ?? 'todo',
  ]);
}

function formatOffsetDateTime(ymd: string, hhmm: string): { date: string; time: string } {
  const [y, m, d] = ymd.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  return {
    date: `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
      dt.getUTCDate()
    ).padStart(2, '0')}`,
    time: `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(
      2,
      '0'
    )}`,
  };
}

export function taskToGoogleEventPayload(
  task: Pick<Task, 'id' | 'title' | 'notes' | 'dueDate' | 'dueTime' | 'durationMinutes' | 'status'>,
  calendarTimeZone = 'UTC'
): Record<string, unknown> | null {
  if (!task.dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)) {
    return null;
  }

  const summary = task.status === 'done' ? `[Done] ${task.title}` : task.title;
  const description = task.notes || '';
  const extendedProperties = {
    private: {
      dwpTaskId: task.id,
    },
  };

  if (task.dueTime && /^\d{2}:\d{2}$/.test(task.dueTime)) {
    const duration =
      typeof task.durationMinutes === 'number' && task.durationMinutes > 0
        ? Math.min(1440, Math.round(task.durationMinutes))
        : 30;
    const [hh, mm] = task.dueTime.split(':').map(Number);
    const totalEndMins = hh * 60 + mm + duration;
    const extraDays = Math.floor(totalEndMins / 1440);
    const endMinsInDay = totalEndMins % 1440;
    const endDate = extraDays > 0 ? addDaysToYmd(task.dueDate, extraDays) : task.dueDate;
    const endTime = `${String(Math.floor(endMinsInDay / 60)).padStart(2, '0')}:${String(
      endMinsInDay % 60
    ).padStart(2, '0')}`;
    const startNorm = formatOffsetDateTime(task.dueDate, task.dueTime);

    return {
      summary,
      description,
      start: {
        dateTime: `${startNorm.date}T${startNorm.time}:00`,
        timeZone: calendarTimeZone || 'UTC',
      },
      end: {
        dateTime: `${endDate}T${endTime}:00`,
        timeZone: calendarTimeZone || 'UTC',
      },
      extendedProperties,
    };
  }

  return {
    summary,
    description,
    start: {
      date: task.dueDate,
    },
    end: {
      date: addDaysToYmd(task.dueDate, 1),
    },
    extendedProperties,
  };
}
