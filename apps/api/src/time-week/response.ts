import { hoursHistorySchema, hoursPersonSchema } from "../attendance/response";
import { TIME_WEEK_STATUSES } from "../database/schema";
import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

const weekInfoSchema = z
  .object({
    id: z.string(),
    status: z.enum(TIME_WEEK_STATUSES),
    minutes: z.number().openapi({
      description:
        "What was handed in; follows a correction of the approved week.",
    }),
    note: z.string().nullable(),
    submittedAt: responseTimestamp,
    decidedAt: nullableResponseTimestamp,
    decidedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
    reason: z.string().nullable().openapi({ description: "Why it came back." }),
  })
  .openapi("TimeWeekStatus");

const hours = {
  attendanceSeconds: z.number(),
  plannedSeconds: z.number(),
  overtimeSeconds: z.number(),
  openQuestions: z.number().openapi({
    description:
      "Attendance entries of the week that are open too long or not looked at.",
  }),
};

export const timeWeekSchema = z
  .object({
    person: hoursPersonSchema,
    weekStart: z.string(),
    today: z.string(),
    timeZone: z.string(),
    signOff: z.boolean().openapi({
      description: "Whether weeks are handed in and approved here.",
    }),
    attendanceOn: z.boolean(),
    week: weekInfoSchema
      .nullable()
      .openapi({ description: "Null: not handed in." }),
    running: z.boolean().openapi({
      description: "A timer of this week still runs; its time isn't counted.",
    }),
    rows: z.array(
      z.object({
        task: z
          .object({
            id: z.string(),
            title: z.string(),
            number: z.number().nullable(),
            projectId: z.string(),
            projectName: z.string(),
            projectSlug: z.string(),
            inTrash: z.boolean(),
          })
          .nullable()
          .openapi({
            description:
              "Null for the time in projects the caller can't see, together.",
          }),
        days: z
          .array(z.number())
          .openapi({ description: "Seconds, Monday to Sunday." }),
        seconds: z.number(),
        entries: z.array(
          z.object({
            id: z.string(),
            day: z.string(),
            startTime: responseTimestamp,
            endTime: nullableResponseTimestamp,
            seconds: z.number().nullable().openapi({
              description:
                "Null while the timer runs. Below zero for a correction that takes time off.",
            }),
            description: z.string().nullable(),
            billable: z.boolean(),
            correctsId: z.string().nullable(),
            operationName: z.string().nullable(),
          }),
        ),
      }),
    ),
    days: z.array(
      z.object({
        day: z.string(),
        seconds: z.number(),
        attendanceSeconds: z.number(),
        plannedSeconds: z.number(),
        overtimeSeconds: z.number(),
        closed: z.boolean(),
        away: z.object({ hours: z.number().nullable() }).nullable(),
      }),
    ),
    seconds: z.number(),
    ...hours,
    history: hoursHistorySchema,
    may: z.object({
      submit: z.boolean(),
      withdraw: z.boolean(),
      decide: z.boolean(),
      reopen: z.boolean(),
      correct: z.boolean(),
    }),
  })
  .openapi("TimeWeek");

export const timeWeekListSchema = z
  .object({
    weekStart: z.string(),
    signOff: z.boolean(),
    attendanceOn: z.boolean(),
    people: z.array(
      z.object({
        person: hoursPersonSchema,
        week: weekInfoSchema.nullable(),
        seconds: z.number(),
        ...hours,
        mayDecide: z.boolean(),
      }),
    ),
  })
  .openapi("TimeWeekList");

export const waitingWeeksSchema = z
  .object({
    weeks: z.array(
      z.object({
        person: hoursPersonSchema,
        weekStart: z.string(),
        week: weekInfoSchema,
        ...hours,
      }),
    ),
  })
  .openapi("WaitingTimeWeeks");

export const weekIdSchema = z.object({ id: z.string() }).openapi("TimeWeekId");

export const approveWeeksSchema = z
  .object({
    results: z.array(
      z.object({
        weekId: z.string(),
        approved: z.boolean(),
        message: z.string().nullable(),
      }),
    ),
  })
  .openapi("ApprovedTimeWeeks");
