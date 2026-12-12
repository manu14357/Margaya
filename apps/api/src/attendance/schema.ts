import { z } from "../openapi";
import { isMonday } from "../time-week/week";
import { isValidDateString } from "../utils/calendar-date";
import { MAX_ATTENDANCE_NOTE, MAX_BULK_ENTRIES } from "./types";

const day = z
  .string()
  .refine(isValidDateString, "Expected a date, YYYY-MM-DD")
  .openapi({ format: "date", example: "2026-01-31" });
const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .openapi({ type: "string", format: "date-time" });
const reason = z.string().trim().min(1).max(500).openapi({
  description: "Why; kept in the history for whoever sees these hours.",
});
const note = z.string().max(MAX_ATTENDANCE_NOTE);

export const weekStartField = z
  .string()
  .refine(isMonday, "Expected a Monday, YYYY-MM-DD")
  .openapi({ format: "date", example: "2026-01-26" });

export const workspaceParam = z.object({ workspaceId: z.string() });
export const attendanceParam = workspaceParam.extend({
  attendanceId: z.string(),
});

export const clockBody = z
  .object({
    note: note.optional(),
    leftAt: instant.optional().openapi({
      type: "string",
      format: "date-time",
      description:
        "Only after a forgotten clock-out: when the person really left. The clock itself always uses the server's time.",
    }),
  })
  .openapi("ClockInput");

const peopleFilter = z.object({
  userId: z.string().optional(),
  departmentId: z.string().optional().openapi({
    description: "Its people and those of the departments below it.",
  }),
});

export const nowQuery = peopleFilter;
export const listAttendanceQuery = peopleFilter.extend({
  from: day,
  to: day,
  review: z.enum(["true", "false"]).optional().openapi({
    description:
      "true: every entry that waits for somebody to look at it, whatever its day.",
  }),
});
export const exportAttendanceQuery = peopleFilter.extend({
  from: day,
  to: day,
});
export const attendanceWeekQuery = peopleFilter.extend({
  weekStart: weekStartField,
});

export const addAttendanceBody = z
  .object({
    userId: z.string(),
    clockIn: instant,
    clockOut: instant,
    note: note.nullable().optional(),
    reason,
  })
  .openapi("AddAttendanceInput");

export const correctAttendanceBody = z
  .object({
    clockIn: instant.optional(),
    clockOut: instant.optional(),
    note: note.nullable().optional(),
    reason,
  })
  .openapi("CorrectAttendanceInput");

export const reasonBody = z.object({ reason }).openapi("AttendanceReasonInput");

export const reviewBody = z
  .object({ attendanceIds: z.array(z.string()).min(1).max(MAX_BULK_ENTRIES) })
  .openapi("ReviewAttendanceInput");
