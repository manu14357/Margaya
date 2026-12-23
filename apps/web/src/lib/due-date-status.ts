import { differenceInCalendarDays } from "date-fns";

export type DueDateStatus =
  | "overdue"
  | "due-soon"
  | "far-future"
  | "no-due-date";

type CompletionColumn = { slug: string; isFinal: boolean };

// Columns are user-configurable, so completion comes from the column's isFinal
// flag. The slug check is the fallback for surfaces that render before columns
// load, or that never have them.
export function isTaskCompleted(
  status: string,
  columns?: CompletionColumn[],
): boolean {
  if (columns?.length) {
    return columns.find((column) => column.slug === status)?.isFinal ?? false;
  }
  // Archiving says nothing about completion: archived tasks keep their
  // column.
  return status === "done";
}

export function getDueDateStatus(
  dueDate: string | null,
  isCompleted = false,
): DueDateStatus {
  if (!dueDate) return "no-due-date";
  // A finished task cannot be late, so it keeps the neutral badge.
  if (isCompleted) return "far-future";

  // Whole days as this person sees them: a date shown as yesterday is
  // overdue from midnight on, not from the hour it was stored with.
  const diffInDays = differenceInCalendarDays(new Date(dueDate), new Date());

  if (diffInDays < 0) return "overdue";
  if (diffInDays <= 3) return "due-soon";
  return "far-future";
}

// Overdue reads red and soon reads amber; the ring keeps the pill visible on
// tinted rows. Text tokens stay above 4.5:1 on their own wash in both themes.
export const dueDateStatusColors = {
  overdue:
    "bg-destructive/10 text-destructive-foreground ring-1 ring-destructive/25",
  "due-soon": "bg-warning/12 text-warning-foreground ring-1 ring-warning/30",
  "far-future": "bg-muted/60 text-muted-foreground",
  "no-due-date": "bg-muted/60 text-muted-foreground",
} as const;

export const dueDateStatusIcons = {
  overdue: "calendar-x",
  "due-soon": "calendar-clock",
  "far-future": "calendar",
  "no-due-date": "calendar",
} as const;
