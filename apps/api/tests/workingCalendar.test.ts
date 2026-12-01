import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  countPausedWorkingDays,
  effectiveStartDate,
  isWorkingDay,
  nextWorkingDay,
  toIstDateKey,
  workingDaysBetween,
} from '../src/lib/workingCalendar.js';

function ist(isoWithoutOffset: string): Date {
  return new Date(`${isoWithoutOffset}+05:30`);
}

describe('workingCalendar (IST)', () => {
  describe('isWorkingDay', () => {
    it('treats all Sundays as non-working days', () => {
      // 2026-12-06, 2026-12-13, 2026-12-20, 2026-12-27 are Sundays
      expect(isWorkingDay(ist('2026-12-06T10:00:00'))).toBe(false);
      expect(isWorkingDay(ist('2026-12-13T10:00:00'))).toBe(false);
      expect(isWorkingDay(ist('2026-12-20T10:00:00'))).toBe(false);
      expect(isWorkingDay(ist('2026-12-27T10:00:00'))).toBe(false);
    });

    it('distinguishes 1st/3rd/5th Saturdays (working) from 2nd/4th Saturdays (non-working)', () => {
      // August 2026 has 5 Saturdays: 1, 8, 15, 22, 29
      expect(isWorkingDay(ist('2026-08-01T10:00:00'))).toBe(true); // 1st Saturday
      expect(isWorkingDay(ist('2026-08-08T10:00:00'))).toBe(false); // 2nd Saturday
      expect(isWorkingDay(ist('2026-08-15T10:00:00'))).toBe(true); // 3rd Saturday
      expect(isWorkingDay(ist('2026-08-22T10:00:00'))).toBe(false); // 4th Saturday
      expect(isWorkingDay(ist('2026-08-29T10:00:00'))).toBe(true); // 5th Saturday
    });

    it('treats holidays as non-working days regardless of input format (array, Set, Date, provider)', () => {
      const target = ist('2026-12-07T11:00:00'); // Monday
      expect(isWorkingDay(target)).toBe(true);
      expect(isWorkingDay(target, ['2026-12-07'])).toBe(false);
      expect(isWorkingDay(target, new Set(['2026-12-07']))).toBe(false);
      expect(isWorkingDay(target, [ist('2026-12-07T00:00:00')])).toBe(false);
      expect(isWorkingDay(target, ['2026-12-07T09:00:00+05:30'])).toBe(false);
      expect(isWorkingDay(target, () => ['2026-12-07'])).toBe(false);
    });

    it('throws on invalid holiday string', () => {
      expect(() => isWorkingDay(ist('2026-12-07T11:00:00'), ['invalid-date'])).toThrow(
        /Invalid holiday date/,
      );
    });
  });

  describe('nextWorkingDay', () => {
    it('skips consecutive holidays and weekends', () => {
      // Fri Dec 11 -> Sat Dec 12 (2nd Sat, off) -> Sun Dec 13 (off) -> Mon Dec 14 (hol) -> Tue Dec 15 (hol) -> Wed Dec 16
      const holidays = ['2026-12-14', '2026-12-15'];
      const next = nextWorkingDay(ist('2026-12-11T15:00:00'), holidays);
      expect(toIstDateKey(next)).toBe('2026-12-16');
      expect(next.toISOString()).toBe(ist('2026-12-16T00:00:00').toISOString());
    });
  });

  describe('effectiveStartDate', () => {
    it('counts Friday 17:00 IST from Friday itself (Day 0)', () => {
      const start = effectiveStartDate(ist('2026-12-04T17:00:00'));
      expect(toIstDateKey(start)).toBe('2026-12-04');
    });

    it('counts exactly 18:00:00 IST on a working day as same day, and 18:01 as next working day', () => {
      const atCutoff = effectiveStartDate(ist('2026-12-04T18:00:00'));
      expect(toIstDateKey(atCutoff)).toBe('2026-12-04');

      // Dec 4 is Friday; Dec 5 is 1st Saturday (working)
      const afterCutoff = effectiveStartDate(ist('2026-12-04T18:01:00'));
      expect(toIstDateKey(afterCutoff)).toBe('2026-12-05');

      // On Friday before a 2nd Saturday (Dec 11 18:01), skips 2nd Sat (Dec 12) and Sun (Dec 13) -> Mon Dec 14
      const afterCutoffBefore2ndSat = effectiveStartDate(ist('2026-12-11T18:01:00'));
      expect(toIstDateKey(afterCutoffBefore2ndSat)).toBe('2026-12-14');
    });

    it('moves submissions on 2nd Saturday, Sunday, or holiday to the next working day', () => {
      expect(toIstDateKey(effectiveStartDate(ist('2026-12-12T11:00:00')))).toBe('2026-12-14'); // 2nd Sat -> Mon
      expect(toIstDateKey(effectiveStartDate(ist('2026-12-06T11:00:00')))).toBe('2026-12-07'); // Sun -> Mon
      expect(toIstDateKey(effectiveStartDate(ist('2026-12-07T11:00:00'), ['2026-12-07']))).toBe(
        '2026-12-08',
      ); // Holiday Mon -> Tue
    });
  });

  describe('addWorkingDays & panel scenarios', () => {
    it('computes deadline for Friday 17:00 submission when next Monday is a holiday', () => {
      const holidays = ['2026-12-07']; // Monday Dec 7 is holiday
      const start = effectiveStartDate(ist('2026-12-04T17:00:00'), holidays);
      expect(toIstDateKey(start)).toBe('2026-12-04'); // Day 0: Fri Dec 4

      // Working days after Fri Dec 4:
      // Day 1: Sat Dec 5 (1st Sat)
      // (Sun Dec 6 off, Mon Dec 7 holiday)
      // Day 2: Tue Dec 8
      const ackDeadline = addWorkingDays(start, 2, holidays);
      expect(ackDeadline.toISOString()).toBe(ist('2026-12-08T18:00:00').toISOString());

      // Day 3: Wed Dec 9, Day 4: Thu Dec 10, Day 5: Fri Dec 11
      // (Sat Dec 12 is 2nd Sat off, Sun Dec 13 off)
      // Day 6: Mon Dec 14, Day 7: Tue Dec 15
      const resolveDeadline = addWorkingDays(start, 7, holidays);
      expect(resolveDeadline.toISOString()).toBe(ist('2026-12-15T18:00:00').toISOString());
    });

    it('handles n = 0 and rejects negative or non-integer working days', () => {
      const zero = addWorkingDays(ist('2026-12-04T10:00:00'), 0);
      expect(zero.toISOString()).toBe(ist('2026-12-04T18:00:00').toISOString());

      expect(() => addWorkingDays(ist('2026-12-04T10:00:00'), -1)).toThrow(/non-negative integer/);
      expect(() => addWorkingDays(ist('2026-12-04T10:00:00'), 1.5)).toThrow(/non-negative integer/);
    });

    it('crosses month and year boundaries accurately', () => {
      // Thu Dec 31, 2026 + 2 working days with Jan 1, 2027 holiday -> Sat Jan 2 (1st Sat, Day 1), Sun Jan 3 off, Mon Jan 4 (Day 2)
      const start = effectiveStartDate(ist('2026-12-31T10:00:00'), ['2027-01-01']);
      const deadline = addWorkingDays(start, 2, ['2027-01-01']);
      expect(deadline.toISOString()).toBe(ist('2027-01-04T18:00:00').toISOString());

      // Jan 30, 2026 (Fri) + 2 working days -> Sat Jan 31 (5th Sat, Day 1), Sun Feb 1 off, Mon Feb 2 (Day 2)
      const janStart = effectiveStartDate(ist('2026-01-30T10:00:00'));
      const febDeadline = addWorkingDays(janStart, 2);
      expect(febDeadline.toISOString()).toBe(ist('2026-02-02T18:00:00').toISOString());
    });

    it('handles leap year Feb 29 (2024) vs non-leap year (2025)', () => {
      // 2024 is leap year: Wed Feb 28 + 2 working days -> Thu Feb 29 (Day 1), Fri Mar 1 (Day 2)
      const leapDeadline = addWorkingDays(ist('2024-02-28T10:00:00'), 2);
      expect(toIstDateKey(leapDeadline)).toBe('2024-03-01');

      // 2025 is non-leap year: Fri Feb 28 + 2 working days -> Sat Mar 1 (1st Sat, Day 1), Sun Mar 2 off, Mon Mar 3 (Day 2)
      const nonLeapDeadline = addWorkingDays(ist('2025-02-28T10:00:00'), 2);
      expect(toIstDateKey(nonLeapDeadline)).toBe('2025-03-03');
    });
  });

  describe('workingDaysBetween & countPausedWorkingDays', () => {
    it('satisfies workingDaysBetween(start, addWorkingDays(start, n)) === n', () => {
      const holidays = ['2026-12-07', '2026-12-14'];
      const start = effectiveStartDate(ist('2026-12-04T14:00:00'), holidays);
      const deadline = addWorkingDays(start, 7, holidays);
      expect(workingDaysBetween(start, deadline, holidays)).toBe(7);
    });

    it('returns 0 for same day or reversed order', () => {
      const d1 = ist('2026-12-04T10:00:00');
      const d2 = ist('2026-12-04T17:00:00');
      expect(workingDaysBetween(d1, d2)).toBe(0);
      expect(workingDaysBetween(ist('2026-12-08T10:00:00'), d1)).toBe(0);
    });

    it('counts pause spanning weekends and holidays accurately', () => {
      const holidays = ['2026-12-07']; // Mon Dec 7
      // Paused Fri Dec 4 17:00, resumed Tue Dec 8 11:00 -> Sat Dec 5 (1), Sun Dec 6 (off), Mon Dec 7 (hol), Tue Dec 8 (2)
      const pausedDays = countPausedWorkingDays(
        ist('2026-12-04T17:00:00'),
        ist('2026-12-08T11:00:00'),
        holidays,
      );
      expect(pausedDays).toBe(2);

      // Shifting a deadline forward by those 2 paused working days moves it by exactly 2 working days
      const originalDeadline = addWorkingDays(ist('2026-12-04T00:00:00'), 7, holidays);
      const shiftedDeadline = addWorkingDays(originalDeadline, pausedDays, holidays);
      expect(workingDaysBetween(originalDeadline, shiftedDeadline, holidays)).toBe(2);
    });

    it('handles multiple pauses and zero-length pauses', () => {
      const pause1 = countPausedWorkingDays(ist('2026-12-04T10:00:00'), ist('2026-12-05T15:00:00')); // 1 working day (Sat Dec 5)
      const zeroPause = countPausedWorkingDays(
        ist('2026-12-06T10:00:00'),
        ist('2026-12-06T10:00:00'),
      );
      const reversedPause = countPausedWorkingDays(
        ist('2026-12-08T10:00:00'),
        ist('2026-12-06T10:00:00'),
      );
      const pause2 = countPausedWorkingDays(ist('2026-12-11T10:00:00'), ist('2026-12-14T10:00:00')); // skips 2nd Sat Dec 12 & Sun Dec 13 -> 1 working day (Mon Dec 14)

      expect(pause1).toBe(1);
      expect(zeroPause).toBe(0);
      expect(reversedPause).toBe(0);
      expect(pause2).toBe(1);
      expect(pause1 + zeroPause + pause2).toBe(2);
    });
  });
});
