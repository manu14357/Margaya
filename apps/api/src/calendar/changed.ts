import { publishEvent } from "../events";
import { publishScheduleChange } from "../schedule/platform";

/** The audit log and the planner listen; ids and field names only. */
export const CALENDAR_CHANGED_EVENT = "schedule.calendar_changed" as const;
export type CalendarChangedEvent = {
  workspaceId: string;
  userId: string;
  changed: string[];
  siteId: string | null;
};

export async function publishCalendarChange(
  event: CalendarChangedEvent,
): Promise<void> {
  await publishEvent(CALENDAR_CHANGED_EVENT, event);
  await publishScheduleChange({
    workspaceId: event.workspaceId,
    recordType: "calendar",
    recordId: event.siteId ?? event.workspaceId,
  });
}
