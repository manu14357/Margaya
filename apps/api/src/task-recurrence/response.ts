import { responseTimestamp, z } from "../openapi";
import { RECURRENCE_FREQUENCIES, RECURRENCE_TRIGGERS } from "./rule";
import { monthWeekSchema } from "./schema";

const calendarDate = (description: string) =>
  z.string().openapi({ format: "date", description });

const nullableCalendarDate = (description: string) =>
  z
    .string()
    .nullable()
    .openapi({ type: ["string", "null"], format: "date", description });

export const taskRecurrenceSchema = z
  .object({
    taskId: z.string().openapi({
      description: "The series' current instance, which holds the rule.",
    }),
    frequency: z.enum(RECURRENCE_FREQUENCIES),
    interval: z.number().int(),
    weekdays: z.array(z.number().int()).openapi({
      description:
        "Weekly: the days it repeats on (0 Sunday to 6 Saturday). Empty for other frequencies.",
    }),
    monthDay: z.number().int().nullable().openapi({
      description:
        "Monthly and yearly: the day of the month. Null with monthWeek, or when the rule uses the day of the task's date.",
    }),
    monthWeek: monthWeekSchema.nullable().openapi({
      description:
        "Monthly and yearly: with monthWeekday, the 1st to 4th (1 to 4) or last (-1) such weekday of the month. Null when the rule goes by day number.",
    }),
    monthWeekday: z.number().int().nullable().openapi({
      description: "The weekday monthWeek counts, 0 Sunday to 6 Saturday.",
    }),
    skipNonWorkingDays: z.boolean().openapi({
      description:
        "An occurrence on a day the workspace does not work lands on the next working day.",
    }),
    resetSubtasks: z.boolean().openapi({
      description:
        "The next instance gets an open copy of this one's sub-tasks.",
    }),
    trigger: z.enum(RECURRENCE_TRIGGERS),
    anchorDate: calendarDate(
      "The current instance's occurrence date in the workspace's time zone; the pattern counts from it.",
    ),
    endDate: nullableCalendarDate("Last day an instance may fall on."),
    maxOccurrences: z.number().int().nullable(),
    occurrenceCount: z.number().int().openapi({
      description: "Instances so far, the first task included.",
    }),
    nextDate: nullableCalendarDate(
      "The next instance's date, after any move to a working day: when the schedule creates it, or the date it gets if this one is completed today. Null once the series has ended.",
    ),
    createdAt: responseTimestamp,
    updatedAt: responseTimestamp,
  })
  .openapi("TaskRecurrence");

export const taskRecurrenceResultSchema = z
  .object({
    recurrence: taskRecurrenceSchema.nullable().openapi({
      description: "The task's repeat rule, or null when it does not repeat.",
    }),
  })
  .openapi("TaskRecurrenceResult");
