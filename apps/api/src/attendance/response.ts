import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const hoursPersonSchema = z
  .object({ id: z.string(), name: z.string(), image: z.string().nullable() })
  .openapi("HoursPerson");
const named = z.object({ id: z.string(), name: z.string() }).nullable();

const shift = z
  .object({
    name: z.string(),
    startTime: z.string().openapi({ example: "06:00" }),
    endTime: z.string().openapi({ example: "14:00" }),
  })
  .nullable();

export const clockSchema = z
  .object({
    enabled: z.boolean().openapi({
      description: "Whether the workspace clocks in and out.",
    }),
    serverNow: responseTimestamp,
    timeZone: z.string(),
    person: hoursPersonSchema,
    shift: shift.unwrap().extend({ breakMinutes: z.number() }).nullable(),
    open: z
      .object({
        id: z.string(),
        clockIn: responseTimestamp,
        forgotten: z.boolean().openapi({
          description:
            "Open for longer than the workspace allows: clocking in or out needs leftAt.",
        }),
      })
      .nullable()
      .openapi({ description: "Null when clocked out." }),
    today: z.object({
      day: z.string(),
      seconds: z.number(),
      breakSeconds: z.number(),
      plannedSeconds: z.number(),
      entries: z.array(
        z.object({
          id: z.string(),
          clockIn: responseTimestamp,
          clockOut: nullableResponseTimestamp,
        }),
      ),
    }),
    week: z.object({
      seconds: z.number(),
      plannedSeconds: z.number(),
      overtimeSeconds: z.number(),
    }),
  })
  .openapi("Clock");

export const attendanceListSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    entries: z.array(
      z
        .object({
          id: z.string(),
          person: hoursPersonSchema,
          day: z.string().openapi({
            description:
              "The day it counts on. A night shift counts on the day it began.",
          }),
          timeZone: z.string(),
          clockIn: responseTimestamp,
          clockOut: nullableResponseTimestamp,
          seconds: z.number().nullable().openapi({
            description: "From clock-in to clock-out, before any break.",
          }),
          note: z.string().nullable(),
          forgotten: z.boolean(),
          editedAt: nullableResponseTimestamp,
          editedBy: named,
          reviewedBy: named,
          needsReview: z.boolean(),
          voided: z.boolean(),
          mayChange: z.boolean(),
          mayDecide: z.boolean(),
        })
        .openapi("AttendanceEntry"),
    ),
    truncated: z.boolean(),
  })
  .openapi("AttendanceList");

export const ATTENDANCE_STATES = [
  "in",
  "forgotten",
  "away",
  "out",
  "expected",
  "off",
] as const;

export const attendanceNowSchema = z
  .object({
    serverNow: responseTimestamp,
    people: z.array(
      z.object({
        person: hoursPersonSchema,
        state: z.enum(ATTENDANCE_STATES).openapi({
          description:
            "in: clocked in; forgotten: in for longer than the workspace allows; away: planned absence, never why; out: was in today; expected: should work today and isn't in; off: no work planned today.",
        }),
        since: nullableResponseTimestamp,
        lastOut: nullableResponseTimestamp,
        seconds: z.number(),
        timeZone: z.string(),
        shift,
      }),
    ),
  })
  .openapi("AttendanceNow");

export const dayHoursSchema = z
  .object({
    day: z.string(),
    seconds: z.number().openapi({
      description: "Between clocking in and out, the break taken off.",
    }),
    breakSeconds: z.number(),
    plannedSeconds: z.number(),
    overtimeSeconds: z.number(),
    closed: z.boolean(),
    away: z
      .object({ hours: z.number().nullable() })
      .nullable()
      .openapi({ description: "Away that day, and never why." }),
  })
  .openapi("AttendanceDay");

export const attendanceWeekSchema = z
  .object({
    weekStart: z.string(),
    people: z.array(
      z.object({
        person: hoursPersonSchema,
        days: z.array(dayHoursSchema),
        seconds: z.number(),
        plannedSeconds: z.number(),
        overtimeSeconds: z.number(),
        shiftName: z.string().nullable(),
        openQuestions: z.number().openapi({
          description: "Entries that are still open too long or not looked at.",
        }),
      }),
    ),
  })
  .openapi("AttendanceWeek");

export const hoursHistorySchema = z
  .array(
    z.object({
      id: z.string(),
      action: z.string(),
      at: responseTimestamp,
      actor: named,
      reason: z.string().nullable(),
      changes: z.record(
        z.string(),
        z.object({ from: z.unknown(), to: z.unknown() }),
      ),
    }),
  )
  .openapi("HoursHistory");

export const attendanceIdSchema = z
  .object({ id: z.string() })
  .openapi("AttendanceId");

export const reviewedSchema = z
  .object({ reviewed: z.array(z.string()) })
  .openapi("ReviewedAttendance");
