import { isValidDateString, listDays, shiftDate } from "../utils/calendar-date";
import {
  localDateString,
  startOfLocalDayUtc,
  startOfNextLocalDayUtc,
} from "../utils/zoned-date";

// A week is Monday to Sunday in the workspace's time zone. Time counts on
// the day it started, as Costing and the time report do.

/** 0 Sunday to 6 Saturday. */
export const weekdayOf = (day: string) =>
  new Date(`${day}T00:00:00Z`).getUTCDay();

export const mondayOf = (day: string) =>
  shiftDate(day, -((weekdayOf(day) + 6) % 7));

/** The seven days of the week that starts on this Monday. */
export const daysOfWeek = (weekStart: string) =>
  listDays(weekStart, shiftDate(weekStart, 6));

/** The Monday of the week an instant belongs to. */
export const weekOf = (instant: Date, timezone: string) =>
  mondayOf(localDateString(instant, timezone));

export const isMonday = (day: string) =>
  isValidDateString(day) && weekdayOf(day) === 1;

/** The instants a week starts at and ends before. */
export function weekRange(weekStart: string, timezone: string) {
  return {
    from: startOfLocalDayUtc(weekStart, timezone),
    until: startOfNextLocalDayUtc(shiftDate(weekStart, 6), timezone),
  };
}
