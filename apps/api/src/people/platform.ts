// The People app's door to the shared platform frame. Every folder of the
// app goes through these names.

import { publishEvent } from "../events";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  PEOPLE_APP_KEY,
  PEOPLE_CHANGED_EVENT,
  type PeopleChangedEvent,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

/** Route middleware: 403 APP_DISABLED while the People app is off. */
export const requirePeopleApp = () => requireWorkspaceApp(PEOPLE_APP_KEY);

export function isPeopleAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, PEOPLE_APP_KEY);
}

/** After the commit: tells open clients to refetch. */
export function publishPeopleChange(event: PeopleChangedEvent) {
  return publishEvent(PEOPLE_CHANGED_EVENT, event);
}
