// Every date in the demo is counted from today, so it always looks fresh.

const DAY_MS = 86_400_000;

/** Midday of the day `offset` days from today, in this computer's time. */
export function base(offset) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
}

/** "2026-01-31" for the day `offset` days from today. */
export function day(offset) {
  const date = base(offset);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The nearest working day (Monday to Friday) `offset` days from today. */
export function workday(offset) {
  return day(workOffset(offset));
}

export function workOffset(offset) {
  const weekday = base(offset).getDay();
  const back = weekday === 6 ? 1 : weekday === 0 ? 2 : 0;
  // Future days move forward to Monday, past days back to Friday.
  if (back === 0) return offset;
  return offset > 0 ? offset + (3 - back) : offset - back;
}

/** An ISO time `offset` days from today at `hour`:`minute` local time. */
export function at(offset, hour = 9, minute = 0) {
  const date = base(offset);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

/** Like `at`, but never on a weekend and never later than a minute ago. */
export function pastAt(offset, hour = 9, minute = 0) {
  const time = new Date(at(workOffset(offset), hour, minute)).getTime();
  return new Date(Math.min(time, Date.now() - 60_000)).toISOString();
}

/** The Monday of the week `weeks` weeks from this one, as a day offset. */
export function mondayOffset(weeks = 0) {
  const weekday = (base(0).getDay() + 6) % 7;
  return weeks * 7 - weekday;
}

export const daysBetween = (from, to) =>
  Math.round((to.getTime() - from.getTime()) / DAY_MS);
