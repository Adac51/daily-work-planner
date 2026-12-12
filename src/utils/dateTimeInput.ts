export interface DateSegments {
  month: string; // 2 digits 01-12
  day: string; // 2 digits 01-31
  year: string; // 4 digits
}

export interface TimeSegments {
  hour12: string; // 2 digits 01-12
  minute: string; // 2 digits 00-59
  period: 'AM' | 'PM';
}

export function isoDateToSegments(isoDate: string | null | undefined): DateSegments | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [year, month, day] = isoDate.split('-');
  return { month, day, year };
}

export function isValidIsoDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(year, month - 1, day, 12, 0, 0);
  return (
    dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day
  );
}

export function segmentsToIsoDate(monthStr: string, dayStr: string, yearStr: string): string | null {
  const m = Number.parseInt(monthStr, 10);
  const d = Number.parseInt(dayStr, 10);
  const y = Number.parseInt(yearStr, 10);
  if (yearStr.length !== 4 || !isValidIsoDate(y, m, d)) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function time24ToSegments(time24: string | null | undefined): TimeSegments | null {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return null;
  const [hhStr, mmStr] = time24.split(':');
  const hh = Number(hhStr);
  const mm = Number(mmStr);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const period: 'AM' | 'PM' = hh >= 12 ? 'PM' : 'AM';
  const hour12Num = hh % 12 === 0 ? 12 : hh % 12;
  return {
    hour12: String(hour12Num).padStart(2, '0'),
    minute: String(mm).padStart(2, '0'),
    period,
  };
}

export function segmentsToTime24(
  hour12Str: string,
  minuteStr: string,
  period: 'AM' | 'PM'
): string | null {
  const h12 = Number.parseInt(hour12Str, 10);
  const m = Number.parseInt(minuteStr, 10);
  if (!Number.isFinite(h12) || !Number.isFinite(m) || h12 < 1 || h12 > 12 || m < 0 || m > 59) {
    return null;
  }
  let h24 = h12;
  if (period === 'AM') {
    h24 = h12 === 12 ? 0 : h12;
  } else {
    h24 = h12 === 12 ? 12 : h12 + 12;
  }
  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTime12Label(time24: string | null | undefined): string {
  const seg = time24ToSegments(time24);
  if (!seg) return '';
  return `${Number(seg.hour12)}:${seg.minute} ${seg.period}`;
}

export function sanitizeHour12Input(
  raw: string,
  _prevHour = ''
): { digits: string; error: string | null; autoAdvance: boolean } {
  const digits = raw.replace(/\D/g, '').slice(0, 2);
  if (!digits) {
    return { digits: '', error: null, autoAdvance: false };
  }
  if (digits.length === 1) {
    return {
      digits,
      error: null,
      autoAdvance: false,
    };
  }
  const n = Number(digits);
  if (n < 1 || n > 12) {
    return {
      digits,
      error: 'Hour must be 01–12',
      autoAdvance: false,
    };
  }
  return { digits, error: null, autoAdvance: true };
}

export function sanitizeMinuteInput(
  raw: string,
  _prevMinute = ''
): { digits: string; error: string | null } {
  const digits = raw.replace(/\D/g, '').slice(0, 2);
  if (!digits) {
    return { digits: '', error: null };
  }
  if (digits.length === 1) {
    return { digits, error: null };
  }
  const n = Number(digits);
  if (n < 0 || n > 59) {
    return {
      digits,
      error: 'Minute must be 00–59',
    };
  }
  return { digits, error: null };
}

export function validateTimeSegments(
  hourStr: string,
  minuteStr: string
): { hourError: string | null; minuteError: string | null; partialError: string | null } {
  let hourError: string | null = null;
  let minuteError: string | null = null;
  let partialError: string | null = null;

  if (hourStr) {
    const h = Number(hourStr);
    if (!/^\d{1,2}$/.test(hourStr) || h < 1 || h > 12) {
      hourError = 'Hour must be 01–12';
    }
  }
  if (minuteStr) {
    const m = Number(minuteStr);
    if (!/^\d{1,2}$/.test(minuteStr) || m < 0 || m > 59) {
      minuteError = 'Minute must be 00–59';
    }
  }
  if (!hourStr && minuteStr) {
    partialError = 'Hour must be 01–12';
  }
  return { hourError, minuteError, partialError };
}

