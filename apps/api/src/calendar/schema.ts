import { z } from "../openapi";
import { isValidDateString } from "../utils/calendar-date";

const id = z.string().min(1).max(64);
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM")
  .openapi({ example: "08:00" });
const days = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .transform((list) => [...new Set(list)].sort((a, b) => a - b))
  .openapi({ description: "0 Sunday to 6 Saturday." });

const notEmpty = {
  message: "nothing to change",
};

export const workspaceParam = z.object({ workspaceId: z.string() });
export const siteParam = workspaceParam.extend({ siteId: z.string() });
export const holidayParam = workspaceParam.extend({
  day: z.string().refine(isValidDateString, {
    message: "Use a real calendar date in YYYY-MM-DD form",
  }),
});
export const holidayQuery = z.object({
  siteId: id.optional().openapi({
    description: "The site whose day off it is; left out: everywhere.",
  }),
});
export const holidayBody = z.object({
  name: z.string().trim().max(120),
  siteId: id.nullable().optional(),
});

export const workspaceHoursBody = z
  .object({ workingDays: days, dayStart: time, dayEnd: time })
  .partial()
  .refine((body) => Object.keys(body).length > 0, notEmpty);

export const siteCalendarBody = z
  .object({
    workingDays: days.nullable(),
    dayStart: time.nullable(),
    dayEnd: time.nullable(),
    staffingRequired: z.boolean().nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, notEmpty);
