// Calendar days as "YYYY-MM-DD", the way the board and the API name them.
// Done in UTC so a day never shifts with the reader's time zone.

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const isDay = (value: string | undefined): value is string =>
  Boolean(value && DAY.test(value) && !Number.isNaN(Date.parse(value)));

/** Today where the reader is. */
export function today(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** The Monday of the day's week. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/**
 * How full a person's day is, as the API warns of it: more than one visit
 * and more hours than their day has. Being away is told on its own.
 */
export function dayLoad(
  planned: readonly { hours: string }[],
  hoursPerDay: string,
): { hours: number; over: boolean } {
  const hours = planned.reduce((sum, visit) => sum + Number(visit.hours), 0);
  return {
    hours,
    over: planned.length > 1 && hours > (Number(hoursPerDay) || 0),
  };
}
