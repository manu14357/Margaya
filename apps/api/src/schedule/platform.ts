// The Scheduling app's door to the shared platform frame. Every folder of the
// app goes through these names.

import { publishEvent } from "../events";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  SCHEDULE_CHANGED_EVENT,
  SCHEDULING_APP_KEY,
  type ScheduleChangedEvent,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

/** Route middleware: 403 APP_DISABLED while the Scheduling app is off. */
export const requireScheduleApp = () => requireWorkspaceApp(SCHEDULING_APP_KEY);

export function isScheduleAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, SCHEDULING_APP_KEY);
}

/** After the commit: tells open clients to refetch. */
export function publishScheduleChange(event: ScheduleChangedEvent) {
  return publishEvent(SCHEDULE_CHANGED_EVENT, event);
}
