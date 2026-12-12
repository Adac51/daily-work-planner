import { useEffect, useRef, useState } from 'react';
import {
  isoDateToSegments,
  sanitizeHour12Input,
  sanitizeMinuteInput,
  segmentsToIsoDate,
  segmentsToTime24,
  time24ToSegments,
} from '../utils/dateTimeInput';

interface SegmentedDateInputProps {
  id?: string;
  value: string;
  onChange: (nextIsoDate: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedDateInput({
  id,
  value,
  onChange,
  ariaLabel = 'Due date',
  className = '',
}: SegmentedDateInputProps) {
  const parsed = isoDateToSegments(value);
  const [month, setMonth] = useState(parsed?.month ?? '');
  const [day, setDay] = useState(parsed?.day ?? '');
  const [year, setYear] = useState(parsed?.year ?? '');

  const groupRef = useRef<HTMLDivElement>(null);
  const monthRef = useRef<HTMLInputElement>(null);
  const dayRef = useRef<HTMLInputElement>(null);
  const yearRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl && groupRef.current?.contains(activeEl)) {
      return;
    }
    const next = isoDateToSegments(value);
    if (next) {
      setMonth(next.month);
      setDay(next.day);
      setYear(next.year);
    } else if (!value) {
      setMonth('');
      setDay('');
      setYear('');
    }
  }, [value]);

  const commitIfValid = (m: string, d: string, y: string) => {
    if (!m && !d && !y) {
      onChange('');
      return;
    }
    const iso = segmentsToIsoDate(m, d, y);
    if (iso) {
      onChange(iso);
    }
  };

  const handleMonthChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    setMonth(digits);
    commitIfValid(digits, day, year);
    if (digits.length === 2 || (digits.length === 1 && Number(digits) > 1)) {
      dayRef.current?.focus();
      dayRef.current?.select();
    }
  };

  const handleDayChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 2);
    setDay(digits);
    commitIfValid(month, digits, year);
    if (digits.length === 2 || (digits.length === 1 && Number(digits) > 3)) {
      yearRef.current?.focus();
      yearRef.current?.select();
    }
  };

  const handleYearChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 4);
    setYear(digits);
    commitIfValid(month, day, digits);
  };

  const handleClear = () => {
    setMonth('');
    setDay('');
    setYear('');
    onChange('');
  };

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex min-h-[42px] items-center gap-1 rounded-lg border border-[#E6E1DA] bg-white px-2.5 py-1.5 text-sm text-[#1F1F1F] focus-within:border-[var(--dwp-accent)] dark:border-[#343434] dark:bg-[#1E1E1E] dark:text-white ${className}`}
    >
      <input
        id={id}
        ref={monthRef}
        type="text"
        inputMode="numeric"
        maxLength={2}
        value={month}
        placeholder="MM"
        aria-label="Month"
        onChange={(e) => handleMonthChange(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          const v = e.currentTarget.value;
          if (v.length === 1 && Number(v) >= 1) {
            const padded = v.padStart(2, '0');
            setMonth(padded);
            commitIfValid(padded, day, year);
          }
        }}
        className="w-7 bg-transparent text-center font-mono text-sm outline-none placeholder:text-[#9CA3AF]"
      />
      <span className="text-[#9CA3AF]">/</span>
      <input
        ref={dayRef}
        type="text"
        inputMode="numeric"
        maxLength={2}
        value={day}
        placeholder="DD"
        aria-label="Day"
        onChange={(e) => handleDayChange(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' && !day) {
            monthRef.current?.focus();
          }
        }}
        onBlur={(e) => {
          const v = e.currentTarget.value;
          if (v.length === 1 && Number(v) >= 1) {
            const padded = v.padStart(2, '0');
            setDay(padded);
            commitIfValid(month, padded, year);
          }
        }}
        className="w-7 bg-transparent text-center font-mono text-sm outline-none placeholder:text-[#9CA3AF]"
      />
      <span className="text-[#9CA3AF]">/</span>
      <input
        ref={yearRef}
        type="text"
        inputMode="numeric"
        maxLength={4}
        value={year}
        placeholder="YYYY"
        aria-label="Year"
        onChange={(e) => handleYearChange(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' && !year) {
            dayRef.current?.focus();
          }
        }}
        className="w-11 bg-transparent text-center font-mono text-sm outline-none placeholder:text-[#9CA3AF]"
      />
      {(month || day || year) && (
        <button
          type="button"
          onClick={handleClear}
          aria-label={`Clear ${ariaLabel}`}
          className="ml-auto rounded px-1.5 py-0.5 text-xs text-[#6B7280] hover:bg-[#F3F0EC] hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#2A2A2A] dark:hover:text-white"
        >
          Clear
        </button>
      )}
    </div>
  );
}

interface SegmentedTimeInputProps {
  id?: string;
  value: string;
  onChange: (nextTime24: string) => void;
  onErrorChange?: (error: string | null) => void;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedTimeInput({
  id,
  value,
  onChange,
  onErrorChange,
  ariaLabel = 'Time',
  className = '',
}: SegmentedTimeInputProps) {
  const parsed = time24ToSegments(value);
  const [hour, setHour] = useState(parsed?.hour12 ?? '');
  const [minute, setMinute] = useState(parsed?.minute ?? '');
  const [period, setPeriod] = useState<'AM' | 'PM'>(parsed?.period ?? 'AM');
  const [hourError, setHourError] = useState<string | null>(null);
  const [minuteError, setMinuteError] = useState<string | null>(null);
  const [partialError, setPartialError] = useState<string | null>(null);

  const groupRef = useRef<HTMLDivElement>(null);
  const hourRef = useRef<HTMLInputElement>(null);
  const minuteRef = useRef<HTMLInputElement>(null);
  const lastCommittedPropRef = useRef<string>(value);
  const onErrorChangeRef = useRef(onErrorChange);
  onErrorChangeRef.current = onErrorChange;

  const validationError =
    hourError && minuteError
      ? `${hourError} · ${minuteError}`
      : hourError || minuteError || partialError;

  useEffect(() => {
    onErrorChangeRef.current?.(validationError);
  }, [validationError]);

  useEffect(() => {
    if (value === lastCommittedPropRef.current) return;
    lastCommittedPropRef.current = value;

    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl && groupRef.current?.contains(activeEl)) {
      return;
    }

    const next = time24ToSegments(value);
    if (next) {
      setHour(next.hour12);
      setMinute(next.minute);
      setPeriod(next.period);
      setHourError(null);
      setMinuteError(null);
      setPartialError(null);
    } else if (!value) {
      setHour('');
      setMinute('');
      setHourError(null);
      setMinuteError(null);
      setPartialError(null);
    }
  }, [value]);

  const commitStrict = (h: string, m: string, p: 'AM' | 'PM', padMissingMinute: boolean) => {
    if (!h && !m) {
      lastCommittedPropRef.current = '';
      onChange('');
      return;
    }
    const effectiveMin = m || (padMissingMinute ? '00' : '');
    if (!h || !effectiveMin) return;
    const t24 = segmentsToTime24(h, effectiveMin, p);
    if (t24) {
      lastCommittedPropRef.current = t24;
      onChange(t24);
    }
  };

  const handleHourChange = (raw: string) => {
    const res = sanitizeHour12Input(raw, hour);
    setHour(res.digits);
    setHourError(res.error);
    if (!res.digits && minute) {
      setPartialError('Hour must be 01–12');
    } else {
      setPartialError(null);
    }
    if (res.error) return;
    if (res.digits && (!minuteError || !minute)) {
      commitStrict(res.digits, minute, period, false);
    } else if (!res.digits && !minute) {
      commitStrict('', '', period, false);
    }
    if (res.autoAdvance) {
      requestAnimationFrame(() => {
        minuteRef.current?.focus();
        minuteRef.current?.select();
      });
    }
  };

  const handleMinuteChange = (raw: string) => {
    const res = sanitizeMinuteInput(raw, minute);
    setMinute(res.digits);
    setMinuteError(res.error);
    if (!hour && res.digits) {
      setPartialError('Hour must be 01–12');
    } else {
      setPartialError(null);
    }
    if (res.error) return;
    if (hour && !hourError && res.digits) {
      commitStrict(hour, res.digits, period, false);
    } else if (!hour && !res.digits) {
      commitStrict('', '', period, false);
    }
  };

  const applyPeriod = (nextPeriod: 'AM' | 'PM') => {
    setPeriod(nextPeriod);
    if (hour && !hourError && !minuteError) {
      const m = minute || '00';
      if (!minute) setMinute('00');
      setPartialError(null);
      commitStrict(hour, m, nextPeriod, true);
    }
  };

  const handleTogglePeriod = () => {
    applyPeriod(period === 'AM' ? 'PM' : 'AM');
  };

  const handleClear = () => {
    setHour('');
    setMinute('');
    setHourError(null);
    setMinuteError(null);
    setPartialError(null);
    lastCommittedPropRef.current = '';
    onChange('');
  };

  const handleGroupBlur = () => {
    requestAnimationFrame(() => {
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (activeEl && groupRef.current?.contains(activeEl)) {
        return;
      }
      if (!hour && !minute) {
        setHourError(null);
        setMinuteError(null);
        setPartialError(null);
        return;
      }
      if (!hour && minute) {
        setPartialError('Hour must be 01–12');
        return;
      }
      const hourNum = Number(hour);
      if (!/^\d{1,2}$/.test(hour) || hourNum < 1 || hourNum > 12) {
        setHourError('Hour must be 01–12');
        return;
      }
      if (!minute) {
        const paddedHour = hour.padStart(2, '0');
        setHour(paddedHour);
        setMinute('00');
        setHourError(null);
        setMinuteError(null);
        setPartialError(null);
        commitStrict(paddedHour, '00', period, true);
      }
    });
  };

  return (
    <div className="inline-flex flex-col items-end">
      <div
        ref={groupRef}
        role="group"
        aria-label={ariaLabel}
        onBlur={handleGroupBlur}
        className={`inline-flex min-h-[42px] items-center gap-1 rounded-lg border bg-white px-2.5 py-1.5 text-sm text-[#1F1F1F] focus-within:border-[var(--dwp-accent)] dark:bg-[#1E1E1E] dark:text-white ${
          validationError
            ? 'border-[#EA5332]'
            : 'border-[#E6E1DA] dark:border-[#343434]'
        } ${className}`}
      >
        <input
          id={id}
          ref={hourRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          value={hour}
          placeholder="HH"
          aria-label="Hour"
          aria-invalid={Boolean(hourError || partialError)}
          onChange={(e) => handleHourChange(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            const v = e.currentTarget.value;
            if (!v) return;
            const n = Number(v);
            if (!/^\d{1,2}$/.test(v) || n < 1 || n > 12) {
              setHourError('Hour must be 01–12');
              return;
            }
            if (v.length === 1) {
              const padded = v.padStart(2, '0');
              setHour(padded);
              setHourError(null);
              if (minute && !minuteError) {
                commitStrict(padded, minute, period, false);
              }
            }
          }}
          className="w-7 bg-transparent text-center font-mono text-sm outline-none placeholder:text-[#9CA3AF]"
        />
        <span className="text-[#9CA3AF]">:</span>
        <input
          ref={minuteRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          value={minute}
          placeholder="MM"
          aria-label="Minute"
          aria-invalid={Boolean(minuteError)}
          onChange={(e) => handleMinuteChange(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !minute) {
              hourRef.current?.focus();
            } else if (e.key === 'a' || e.key === 'A') {
              e.preventDefault();
              applyPeriod('AM');
            } else if (e.key === 'p' || e.key === 'P') {
              e.preventDefault();
              applyPeriod('PM');
            }
          }}
          onBlur={(e) => {
            const v = e.currentTarget.value;
            if (!v) return;
            const n = Number(v);
            if (!/^\d{1,2}$/.test(v) || n < 0 || n > 59) {
              setMinuteError('Minute must be 00–59');
              return;
            }
            if (v.length === 1) {
              const padded = v.padStart(2, '0');
              setMinute(padded);
              setMinuteError(null);
              if (hour && !hourError) {
                commitStrict(hour, padded, period, false);
              }
            }
          }}
          className="w-7 bg-transparent text-center font-mono text-sm outline-none placeholder:text-[#9CA3AF]"
        />
        <button
          type="button"
          onClick={handleTogglePeriod}
          onKeyDown={(e) => {
            if (e.key === 'a' || e.key === 'A') {
              applyPeriod('AM');
            } else if (e.key === 'p' || e.key === 'P') {
              applyPeriod('PM');
            }
          }}
          aria-label={`Toggle AM or PM, currently ${period}`}
          className="ml-1 rounded border border-[#E6E1DA] bg-[#FBF6F0] px-2 py-0.5 font-mono text-xs font-semibold text-[#1F1F1F] hover:bg-[#F3EBE2] dark:border-[#343434] dark:bg-[#262626] dark:text-white dark:hover:bg-[#333333]"
        >
          {period}
        </button>
        {(hour || minute) && (
          <button
            type="button"
            onClick={handleClear}
            aria-label={`Clear ${ariaLabel}`}
            className="ml-auto rounded px-1.5 py-0.5 text-xs text-[#6B7280] hover:bg-[#F3F0EC] hover:text-[#1F1F1F] dark:text-[#999999] dark:hover:bg-[#2A2A2A] dark:hover:text-white"
          >
            ×
          </button>
        )}
      </div>
      {validationError && (
        <span role="alert" className="mt-1 text-[11px] font-medium text-[#EA5332]">
          {validationError}
        </span>
      )}
    </div>
  );
}
