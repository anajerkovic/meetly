import { APP_TIME_ZONE, DEFAULT_LENGTH_MINUTES } from './constants.js';

// Dates are stored in UTC in the database and shown in Zagreb time.

const LONG_DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  timeZone: APP_TIME_ZONE,
});

/** e.g. "Monday, December 14", in the app's time zone. */
export function formatLongDate(date) {
  return LONG_DATE.format(date);
}

const SHORT_DATE_TIME = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: APP_TIME_ZONE,
});

const SHORT_DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: APP_TIME_ZONE,
});

/** e.g. "Fri, Dec 18, 7:00 PM", in the app's time zone. */
export function formatDateTime(date) {
  return SHORT_DATE_TIME.format(date);
}

/** e.g. "Fri, Dec 18", in the app's time zone. */
export function formatDate(date) {
  return SHORT_DATE.format(date);
}

const WEEKDAY_DATE = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  timeZone: APP_TIME_ZONE,
});

const TIME = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: APP_TIME_ZONE,
});

/** e.g. "Friday, Dec 18", in the app's time zone. */
export function formatWeekdayDate(date) {
  return WEEKDAY_DATE.format(date);
}

/**
 * The time part of a time option: "5:00 PM", "5:00 – 7:00 PM", or, when it ends
 * on another day, "9:00 PM – Sat, Dec 19, 3:00 AM".
 */
export function formatTimeRange(startsAt, endsAt) {
  if (!endsAt) return TIME.format(startsAt);
  if (toZonedParts(startsAt).date !== toZonedParts(endsAt).date) {
    return `${TIME.format(startsAt)} – ${formatDateTime(endsAt)}`;
  }
  return TIME.formatRange(startsAt, endsAt);
}

// hourCycle h23 gives "00"–"23"; with h12 or the default, midnight could come out as "24".
const PARTS = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: APP_TIME_ZONE,
});

/**
 * Splits a moment into the local date and time shown in the app's zone,
 * in the formats HTML inputs use: { date: '2026-12-18', time: '17:00' }.
 */
export function toZonedParts(date) {
  const parts = Object.fromEntries(
    PARTS.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** How far the app's zone is ahead of UTC at a given moment, in milliseconds. */
function zoneOffsetMs(date) {
  const { date: day, time } = toZonedParts(date);
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const flooredToMinute = Math.floor(date.getTime() / 60_000) * 60_000;
  return Date.UTC(year, month - 1, dayOfMonth, hour, minute) - flooredToMinute;
}

/**
 * Turns a date and time typed in the form (local time in Zagreb) into a UTC moment.
 * Returns null for values that are not a real local time (e.g. "2026-02-31", or 02:30 on
 * the night the clocks go forward), so the form can show an error.
 * @param {string} day like '2026-12-18'
 * @param {string} time like '17:00'
 */
export function zonedTimeToUtc(day, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null;

  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const asIfUtc = Date.UTC(year, month - 1, dayOfMonth, hour, minute);

  // The offset depends on the date (summer time), so guess it once and correct it once.
  let result = asIfUtc - zoneOffsetMs(new Date(asIfUtc));
  result = asIfUtc - zoneOffsetMs(new Date(result));

  const moment = new Date(result);
  const check = toZonedParts(moment);
  return check.date === day && check.time === time ? moment : null;
}

const DAY_PARTS = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: APP_TIME_ZONE,
});

/** { weekday: 'Friday', day: '18', month: 'December' } for the big date on a confirmed hangout. */
export function formatDayParts(date) {
  const parts = Object.fromEntries(
    DAY_PARTS.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return { weekday: parts.weekday, day: parts.day, month: parts.month };
}

const MONTH_YEAR = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: APP_TIME_ZONE,
});

/** e.g. "December 2026", for grouping the archive by month. */
export function formatMonthYear(date) {
  return MONTH_YEAR.format(date);
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** "3 days left", "5 hours left" or "less than an hour left" until a deadline. */
export function formatTimeLeft(deadline, now) {
  const left = deadline - now;
  if (left >= DAY_MS) {
    const days = Math.floor(left / DAY_MS);
    return `${days} ${days === 1 ? 'day' : 'days'} left`;
  }
  if (left >= HOUR_MS) {
    const hours = Math.floor(left / HOUR_MS);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
  }
  return 'less than an hour left';
}

const MONTH_SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: APP_TIME_ZONE });

/** e.g. "DEC", for the small date block on the dashboard. */
export function formatMonthShort(date) {
  return MONTH_SHORT.format(date).toUpperCase();
}

/** Whole calendar days in Zagreb between two moments, e.g. yesterday 23:00 → today 01:00 is 1. */
export function daysBetween(from, to) {
  const dayNumber = (date) => Date.parse(`${toZonedParts(date).date}T00:00:00Z`) / DAY_MS;
  return dayNumber(to) - dayNumber(from);
}

/** "today", "yesterday" or "5 days ago". */
export function formatDaysAgo(date, now) {
  const days = daysBetween(date, now);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** When a time option ends: start + its length, or + two hours without one. */
export function getEndTime(option) {
  const minutes = option.durationMinutes ?? DEFAULT_LENGTH_MINUTES;
  return new Date(option.startsAt.getTime() + minutes * 60_000);
}

/** The value a <input type="datetime-local"> shows for a moment, e.g. "2026-12-18T17:00". */
export function toDateTimeLocal(date) {
  const { date: day, time } = toZonedParts(date);
  return `${day}T${time}`;
}
