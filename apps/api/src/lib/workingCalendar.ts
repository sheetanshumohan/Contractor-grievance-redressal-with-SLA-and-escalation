import { SLA_CONFIG } from '../config/sla.js';
import { AppError } from '../middleware/errorHandler.js';
import { clock } from '../services/clock.js';

/**
 * IST (Asia/Kolkata) is permanently UTC+05:30 with no daylight saving time.
 *
 * DAY-COUNTING CONVENTION:
 * - Effective start day is Day 0.
 *   - If submitted on a working day at or before 18:00:00 IST, Day 0 is that same IST calendar day.
 *   - If submitted after 18:00:00 IST or on a non-working day (Sunday, 2nd/4th Saturday, or holiday),
 *     Day 0 is the next working day.
 * - `addWorkingDays(start, N)` returns 18:00:00 IST on the Nth working day strictly after `start`'s IST day.
 * - `workingDaysBetween(a, b)` counts working days in the half-open IST calendar-day interval (day(a), day(b)].
 *   Thus, if `deadline = addWorkingDays(start, N)`, then `workingDaysBetween(start, deadline) === N`.
 * - `countPausedWorkingDays(pausedAt, resumedAt)` uses `workingDaysBetween(pausedAt, resumedAt)` so resuming
 *   after a pause shifts the deadline forward by the exact number of working days elapsed during the pause.
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type HolidayEntry = string | Date;
export type HolidayList = ReadonlySet<string> | readonly HolidayEntry[];
export type HolidayInput = HolidayList | (() => HolidayList);

export interface IstDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dayOfWeek: number; // 0 (Sun) .. 6 (Sat)
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function getIstParts(date: Date): IstDateParts {
  const shifted = clock.toDate(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dayOfWeek: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    millisecond: shifted.getUTCMilliseconds(),
  };
}

export function toIstDateKey(date: Date): string {
  const p = getIstParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function makeIstDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date {
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0) - IST_OFFSET_MS;
  return clock.toDate(utcMs);
}

function normalizeHolidays(holidays?: HolidayInput): ReadonlySet<string> {
  if (!holidays) {
    return new Set<string>();
  }
  const resolved = typeof holidays === 'function' ? holidays() : holidays;
  if (resolved instanceof Set) {
    return resolved as ReadonlySet<string>;
  }

  const keys = new Set<string>();
  for (const entry of resolved as readonly HolidayEntry[]) {
    if (typeof entry === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(entry)) {
        keys.add(entry);
      } else {
        const parsedMs = Date.parse(entry);
        if (!Number.isFinite(parsedMs)) {
          throw new AppError(400, 'INVALID_HOLIDAY_DATE', `Invalid holiday date: ${entry}`);
        }
        keys.add(toIstDateKey(clock.toDate(parsedMs)));
      }
    } else {
      keys.add(toIstDateKey(entry));
    }
  }
  return keys;
}

function isNonWorkingDayByParts(parts: IstDateParts, holidayKeys: ReadonlySet<string>): boolean {
  // Every Sunday
  if (parts.dayOfWeek === 0) {
    return true;
  }

  // 2nd and 4th Saturday of each month
  if (parts.dayOfWeek === 6) {
    const nthSaturday = Math.ceil(parts.day / 7);
    if (nthSaturday === 2 || nthSaturday === 4) {
      return true;
    }
  }

  const key = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  return holidayKeys.has(key);
}

function stepIstDay(year: number, month: number, day: number, deltaDays: number): Date {
  return makeIstDate(year, month, day + deltaDays, 0, 0, 0);
}

export function isWorkingDay(date: Date, holidays?: HolidayInput): boolean {
  const holidayKeys = normalizeHolidays(holidays);
  const parts = getIstParts(date);
  return !isNonWorkingDayByParts(parts, holidayKeys);
}

export function nextWorkingDay(date: Date, holidays?: HolidayInput): Date {
  const holidayKeys = normalizeHolidays(holidays);
  const start = getIstParts(date);
  let offset = 1;

  while (true) {
    const candidate = stepIstDay(start.year, start.month, start.day, offset);
    const candidateParts = getIstParts(candidate);
    if (!isNonWorkingDayByParts(candidateParts, holidayKeys)) {
      return candidate;
    }
    offset += 1;
  }
}

export function effectiveStartDate(submittedAt: Date, holidays?: HolidayInput): Date {
  const holidayKeys = normalizeHolidays(holidays);
  const parts = getIstParts(submittedAt);

  const afterCutoff =
    parts.hour > SLA_CONFIG.BUSINESS_CUTOFF_HOUR ||
    (parts.hour === SLA_CONFIG.BUSINESS_CUTOFF_HOUR &&
      (parts.minute > SLA_CONFIG.BUSINESS_CUTOFF_MINUTE ||
        (parts.minute === SLA_CONFIG.BUSINESS_CUTOFF_MINUTE &&
          (parts.second > 0 || parts.millisecond > 0))));

  if (isNonWorkingDayByParts(parts, holidayKeys) || afterCutoff) {
    return nextWorkingDay(submittedAt, holidayKeys);
  }

  return makeIstDate(parts.year, parts.month, parts.day, 0, 0, 0);
}

export function addWorkingDays(start: Date, n: number, holidays?: HolidayInput): Date {
  if (!Number.isInteger(n) || n < 0) {
    throw new AppError(
      400,
      'INVALID_WORKING_DAYS',
      'Working days count must be a non-negative integer',
    );
  }

  const holidayKeys = normalizeHolidays(holidays);
  const startParts = getIstParts(start);

  if (n === 0) {
    return makeIstDate(
      startParts.year,
      startParts.month,
      startParts.day,
      SLA_CONFIG.BUSINESS_CUTOFF_HOUR,
      SLA_CONFIG.BUSINESS_CUTOFF_MINUTE,
      0,
    );
  }

  let remaining = n;
  let offset = 0;

  while (remaining > 0) {
    offset += 1;
    const candidate = stepIstDay(startParts.year, startParts.month, startParts.day, offset);
    const candidateParts = getIstParts(candidate);
    if (!isNonWorkingDayByParts(candidateParts, holidayKeys)) {
      remaining -= 1;
      if (remaining === 0) {
        return makeIstDate(
          candidateParts.year,
          candidateParts.month,
          candidateParts.day,
          SLA_CONFIG.BUSINESS_CUTOFF_HOUR,
          SLA_CONFIG.BUSINESS_CUTOFF_MINUTE,
          0,
        );
      }
    }
  }

  // Unreachable, satisfies TypeScript
  return makeIstDate(startParts.year, startParts.month, startParts.day, 18, 0, 0);
}

export function workingDaysBetween(a: Date, b: Date, holidays?: HolidayInput): number {
  const holidayKeys = normalizeHolidays(holidays);
  const startParts = getIstParts(a);
  const endParts = getIstParts(b);

  const startDayMs = Date.UTC(startParts.year, startParts.month - 1, startParts.day);
  const endDayMs = Date.UTC(endParts.year, endParts.month - 1, endParts.day);

  if (endDayMs <= startDayMs) {
    return 0;
  }

  const totalCalendarDays = Math.round((endDayMs - startDayMs) / MS_PER_DAY);
  let workingDays = 0;

  for (let offset = 1; offset <= totalCalendarDays; offset += 1) {
    const candidate = stepIstDay(startParts.year, startParts.month, startParts.day, offset);
    const candidateParts = getIstParts(candidate);
    if (!isNonWorkingDayByParts(candidateParts, holidayKeys)) {
      workingDays += 1;
    }
  }

  return workingDays;
}

export function countPausedWorkingDays(
  pausedAt: Date,
  resumedAt: Date,
  holidays?: HolidayInput,
): number {
  if (resumedAt.getTime() <= pausedAt.getTime()) {
    return 0;
  }
  return workingDaysBetween(pausedAt, resumedAt, holidays);
}
