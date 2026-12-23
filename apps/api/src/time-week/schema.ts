import { weekStartField, workspaceParam } from "../attendance/schema";
import { z } from "../openapi";
import { MAX_DURATION_SECONDS } from "../time-entry/duration";
import { MAX_BULK_WEEKS, MAX_REASON, MAX_WEEK_NOTE } from "./types";

export { workspaceParam };

export const weekParam = workspaceParam.extend({ weekId: z.string() });
export const personWeekParam = workspaceParam.extend({
  userId: z.string(),
  weekStart: weekStartField,
});
export const weekEntryParam = workspaceParam.extend({
  timeEntryId: z.string(),
});

export const listWeeksQuery = z.object({
  weekStart: weekStartField,
  departmentId: z.string().optional().openapi({
    description: "Its people and those of the departments below it.",
  }),
});

const reason = z.string().trim().min(1).max(MAX_REASON);

export const submitWeekBody = z
  .object({
    weekStart: weekStartField,
    note: z.string().max(MAX_WEEK_NOTE).nullable().optional(),
  })
  .openapi("SubmitTimeWeekInput");

export const weekReasonBody = z
  .object({
    reason: reason.openapi({ description: "Why; the person reads it." }),
  })
  .openapi("TimeWeekReasonInput");

export const approveWeeksBody = z
  .object({ weekIds: z.array(z.string()).min(1).max(MAX_BULK_WEEKS) })
  .openapi("ApproveTimeWeeksInput");

export const correctEntryBody = z
  .object({
    seconds: z.number().int().min(0).max(MAX_DURATION_SECONDS).openapi({
      description:
        "What the entry should come to. 0 takes it out of the hours.",
    }),
    reason: reason.openapi({
      description: "Why; kept in the week's history, not on the task.",
    }),
  })
  .openapi("CorrectTimeEntryInput");
