import type { TimeWeekStatus } from "../database/schema";

export const TIME_WEEK_RECORD_TYPE = "time_week" as const;

export const WEEK_NOT_FOUND = "Week not found";
export const MAX_WEEK_NOTE = 1_000;
export const MAX_REASON = 500;
/** Most weeks one request approves. */
export const MAX_BULK_WEEKS = 200;

/** What happens to a week; the history, webhooks and the audit log name it so. */
export const TIME_WEEK_EVENTS = {
  submitted: "time_week.submitted",
  withdrawn: "time_week.withdrawn",
  approved: "time_week.approved",
  returned: "time_week.returned",
  reopened: "time_week.reopened",
  corrected: "time_week.corrected",
} as const;
export type TimeWeekEventName =
  (typeof TIME_WEEK_EVENTS)[keyof typeof TIME_WEEK_EVENTS];

/** Ids, days and hours; never a note or a reason. */
export type TimeWeekEvent = {
  workspaceId: string;
  weekId: string;
  /** Whose week it is. */
  personId: string;
  weekStart: string;
  minutes: number;
  /** Null: handed back, nothing is handed in any more. */
  status: TimeWeekStatus | null;
  /** Who did it. */
  userId: string;
  /** Corrections: the entry that was corrected. */
  timeEntryId?: string;
};
