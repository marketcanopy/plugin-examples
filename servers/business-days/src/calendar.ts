/**
 * US federal holidays and business-day arithmetic, on plain calendar dates
 * (YYYY-MM-DD, no time zone). A business day is Monday to Friday and not an
 * observed federal holiday: a holiday on a Saturday is observed the Friday
 * before, one on a Sunday the Monday after.
 */
export interface Holiday {
  name: string;
  /** The day the holiday falls on. */
  date: string;
  /** The day offices close for it. */
  observed: string;
}

const DAY_MS = 86_400_000;

export function parseDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
  if (!date || Number.isNaN(date.getTime()) || formatDate(date) !== value) throw new Error(`${value} is not a date in YYYY-MM-DD form`);
  return date;
}

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** The nth weekday (0 Sunday .. 6 Saturday) of a month; n = -1 is the last. */
function nthWeekday(year: number, month: number, weekday: number, n: number): Date {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month, 1));
    return addDays(first, ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7);
  }
  const last = new Date(Date.UTC(year, month + 1, 0));
  return addDays(last, -((last.getUTCDay() - weekday + 7) % 7));
}

function observedDay(date: Date): Date {
  const weekday = date.getUTCDay();
  return weekday === 6 ? addDays(date, -1) : weekday === 0 ? addDays(date, 1) : date;
}

/** The holidays of one year, by the day they fall on. */
function holidaysFalling(year: number): Holiday[] {
  const fixed = (month: number, day: number): Date => new Date(Date.UTC(year, month, day));
  const list: [string, Date][] = [
    ["New Year's Day", fixed(0, 1)],
    ['Birthday of Martin Luther King, Jr.', nthWeekday(year, 0, 1, 3)],
    ["Washington's Birthday", nthWeekday(year, 1, 1, 3)],
    ['Memorial Day', nthWeekday(year, 4, 1, -1)],
    ['Juneteenth National Independence Day', fixed(5, 19)],
    ['Independence Day', fixed(6, 4)],
    ['Labor Day', nthWeekday(year, 8, 1, 1)],
    ['Columbus Day', nthWeekday(year, 9, 1, 2)],
    ['Veterans Day', fixed(10, 11)],
    ['Thanksgiving Day', nthWeekday(year, 10, 4, 4)],
    ['Christmas Day', fixed(11, 25)],
  ];
  return list.map(([name, date]) => ({ name, date: formatDate(date), observed: formatDate(observedDay(date)) }));
}

/** The holidays whose observed day falls in `year`, in date order. */
export function federalHolidays(year: number): Holiday[] {
  if (!Number.isInteger(year) || year < 1971 || year > 2199) throw new Error('year is between 1971 and 2199');
  return [...holidaysFalling(year - 1), ...holidaysFalling(year), ...holidaysFalling(year + 1)]
    .filter((holiday) => holiday.observed.startsWith(`${year}-`))
    .sort((a, b) => a.observed.localeCompare(b.observed));
}

function holidayOn(date: Date): Holiday | undefined {
  const day = formatDate(date);
  return federalHolidays(date.getUTCFullYear()).find((holiday) => holiday.observed === day);
}

export function isBusinessDay(date: Date): boolean {
  const weekday = date.getUTCDay();
  return weekday !== 0 && weekday !== 6 && !holidayOn(date);
}

/**
 * Moves `days` business days from `start` (negative goes back). The start
 * itself is never counted, so adding 1 to a Friday gives the next Monday.
 */
export function addBusinessDays(start: string, days: number): { date: string; holidaysSkipped: Holiday[] } {
  if (!Number.isInteger(days) || Math.abs(days) > 3650) throw new Error('days is a whole number from -3650 to 3650');
  let date = parseDate(start);
  const step = days < 0 ? -1 : 1;
  const skipped: Holiday[] = [];
  for (let left = Math.abs(days); left > 0; ) {
    date = addDays(date, step);
    const holiday = holidayOn(date);
    if (holiday && date.getUTCDay() !== 0 && date.getUTCDay() !== 6) skipped.push(holiday);
    if (isBusinessDay(date)) left -= 1;
  }
  return { date: formatDate(date), holidaysSkipped: skipped };
}

/** Business days after `start`, up to and including `end`. Negative when `end` is earlier. */
export function countBusinessDays(start: string, end: string): number {
  const from = parseDate(start);
  const to = parseDate(end);
  const sign = to < from ? -1 : 1;
  const [low, high] = sign > 0 ? [from, to] : [to, from];
  if ((high.getTime() - low.getTime()) / DAY_MS > 3650 * 2) throw new Error('the dates are at most 20 years apart');
  let count = 0;
  for (let date = addDays(low, 1); date <= high; date = addDays(date, 1)) if (isBusinessDay(date)) count += 1;
  return sign * count;
}
