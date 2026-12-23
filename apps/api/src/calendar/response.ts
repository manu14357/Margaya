import { z } from "../openapi";
import { HOURS_SOURCES } from "../schedule/codes";

const named = z.object({ id: z.string(), name: z.string() });
const time = z.string().openapi({ example: "08:00" });
const weekdays = z
  .array(z.number())
  .openapi({ description: "0 Sunday to 6 Saturday." });

export const holidayListSchema = z
  .object({
    holidays: z.array(
      z.object({
        day: z.string().openapi({ format: "date" }),
        name: z.string().openapi({
          description: "Empty when nobody gave it one.",
        }),
        site: named.nullable().openapi({ description: "Null: everywhere." }),
      }),
    ),
  })
  .openapi("HolidayList");

export const calendarsSchema = z
  .object({
    workspace: z.object({
      timeZone: z.string(),
      workingDays: weekdays,
      dayStart: time,
      dayEnd: time.openapi({
        description: "At or before dayStart: on the next day.",
      }),
    }),
    sites: z.array(
      named.extend({
        timeZone: z.string(),
        workingDays: weekdays
          .nullable()
          .openapi({ description: "Null: as the workspace." }),
        dayStart: time.nullable(),
        dayEnd: time.nullable(),
        staffingRequired: z.boolean().nullable(),
        shifts: z.array(named).openapi({
          description: "While a site has shifts, they set its hours.",
        }),
      }),
    ),
    workCenters: z.array(
      named.extend({
        site: named.nullable(),
        hoursFrom: z.enum(HOURS_SOURCES),
        hours: z.array(
          z.object({
            name: z.string().nullable(),
            start: time,
            end: time,
            breakMinutes: z.number(),
            days: weekdays,
          }),
        ),
        weekMinutes: z.number().openapi({
          description: "Open in a week without holidays.",
        }),
      }),
    ),
  })
  .openapi("WorkingCalendars");
