export const ATTENDANCE_RECORD_TYPE = "attendance" as const;
export const ATTENDANCE_NOT_FOUND = "Attendance entry not found";
export const ATTENDANCE_OFF =
  "Clocking in and out is turned off in this workspace";

export const MAX_ATTENDANCE_NOTE = 500;
/** The longest one entry may be when a person writes the times. */
export const MAX_ENTRY_HOURS = 24;
/** The longest stretch a list asks for, in days. */
export const MAX_LIST_DAYS = 62;
export const MAX_LIST_ROWS = 2_000;
export const MAX_EXPORT_DAYS = 366;
export const MAX_EXPORT_ROWS = 20_000;
export const MAX_BULK_ENTRIES = 200;

export const ATTENDANCE_EVENTS = {
  clockedIn: "attendance.clocked_in",
  clockedOut: "attendance.clocked_out",
  /** Somebody wrote the times: added, changed, taken out or put back. */
  corrected: "attendance.corrected",
  exported: "attendance.exported",
} as const;

/** Ids and times; never a note or a reason. */
export type AttendanceEvent = {
  workspaceId: string;
  entryId: string;
  /** Whose hours they are. */
  personId: string;
  clockIn: string;
  clockOut: string | null;
  voided: boolean;
  /** Who did it. */
  userId: string;
  change?: "added" | "changed" | "voided" | "restored";
};
