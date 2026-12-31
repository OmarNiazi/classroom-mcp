/**
 * Dates as the student sees them on their own calendar.
 *
 * Everything is kept as plain text such as "2027-01-04" and "23:59". Text in that
 * form sorts correctly and compares directly with the dates an assistant sends.
 */
import type { Coursework } from './classroom.ts';

export interface LocalTime {
  day: string;
  /** Missing when the teacher set a date without a time. */
  time?: string;
}

/** Turns a moment into the student's own date and time. */
export type LocalClock = (instant: Date | string) => LocalTime;

/**
 * Make one per tool call and share it. Creating a formatter is slow, and a call can
 * convert a thousand dates, which would use up Cloudflare's processing time.
 */
export function localClock(timeZone: string): LocalClock {
  // Swedish is the locale whose dates look like "2027-01-04 23:59".
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' });
  return (instant) => {
    const [day = '', time] = formatter.format(new Date(instant)).split(' ');
    return { day, time };
  };
}

/** When the work is due, or null if it has no deadline. */
export function dueTime({ dueDate, dueTime }: Coursework, toLocal: LocalClock): LocalTime | null {
  if (!dueDate) return null;
  const { year, month, day } = dueDate;

  // Without a time, Google's date is already the right calendar day. Shifting it into
  // the student's time zone could move it to the day before or after.
  if (!dueTime) return { day: new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) };

  // Google leaves out zeros, so {} means midnight UTC.
  const { hours = 0, minutes = 0 } = dueTime;
  return toLocal(new Date(Date.UTC(year, month - 1, day, hours, minutes)));
}

/** Text that sorts in time order. A day without a time counts as the end of that day. */
export const sortKey = ({ day, time = '23:59' }: LocalTime) => `${day} ${time}`;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** For example "Mon 2027-01-04 23:59". Assistants often get the weekday wrong, so it is spelled out. */
export function formatTime({ day, time }: LocalTime): string {
  return [WEEKDAYS[new Date(day).getUTCDay()], day, time].filter(Boolean).join(' ');
}

export function daysBefore(day: string, count: number): string {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() - count);
  return date.toISOString().slice(0, 10);
}
