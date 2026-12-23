// The Training app's door to the shared platform frame.

import { publishEvent } from "../events";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  TRAINING_APP_KEY,
  TRAINING_CHANGED_EVENT,
  type TrainingChangedEvent,
} from "./types";

/** Route middleware: 403 APP_DISABLED while the Training app is off. */
export const requireTrainingApp = () => requireWorkspaceApp(TRAINING_APP_KEY);

export function isTrainingAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, TRAINING_APP_KEY);
}

/** After the commit: tells open clients to refetch. */
export function publishTrainingChange(event: TrainingChangedEvent) {
  return publishEvent(TRAINING_CHANGED_EVENT, event);
}
