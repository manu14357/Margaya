// What POST /activity/create accepts. The route is for importers and
// integrations; it must not let a member write history that reads like
// Margaya's own: a built-in change that never happened, or one marked as made
// by an AI agent or an automation.

/** Kinds the task feed shows as real history; only the server writes them. */
const RESERVED_TYPES = new Set([
  "comment",
  "created",
  "status_changed",
  "priority_changed",
  "due_date_changed",
  "assignee_changed",
  "unassigned",
  "title_changed",
  "moved",
  "cycle_changed",
  "module_added",
  "module_removed",
  "estimate_changed",
  "archived",
  "unarchived",
  "restored",
  "deleted",
  "recurred_to",
  "recurred_from",
  // Lock-on-close (task-approval/): reopening a locked task.
  "reopened",
]);

/** eventData keys the server sets to attribute a change; never from a client. */
const RESERVED_EVENT_KEYS = ["via", "automation"] as const;

export const MAX_EVENT_DATA_BYTES = 16 * 1024;

export function isReservedActivityType(type: string): boolean {
  // Approval records (task-approval/) are history only the server writes.
  return (
    RESERVED_TYPES.has(type) ||
    type.startsWith("intake_") ||
    type.startsWith("approval_")
  );
}

/** Why the client's eventData can't be stored, or null when it can. */
export function eventDataProblem(
  eventData: Record<string, unknown> | null | undefined,
): string | null {
  if (!eventData) return null;
  const reserved = RESERVED_EVENT_KEYS.find((key) => key in eventData);
  if (reserved) {
    return `eventData.${reserved} is set by Margaya and can't be sent`;
  }
  if (Buffer.byteLength(JSON.stringify(eventData)) > MAX_EVENT_DATA_BYTES) {
    return `eventData must be at most ${MAX_EVENT_DATA_BYTES} bytes`;
  }
  return null;
}
