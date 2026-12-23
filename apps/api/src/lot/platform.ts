// The Lots app's door to the shared platform frame, used by the lot and
// lot-trace folders.

import { publishEvent } from "../events";
import {
  registerSequence,
  registerSequenceFamily,
} from "../numbering/definitions";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  BATCH_SEQUENCE_KEY,
  itemLotSequence,
  LOTS_APP_KEY,
  LOTS_CHANGED_EVENT,
  type LotsChangedEvent,
  RECALL_SEQUENCE_KEY,
  SERIAL_SEQUENCE_KEY,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

for (const [key, prefix] of [
  [BATCH_SEQUENCE_KEY, "B-"],
  [SERIAL_SEQUENCE_KEY, "S-"],
  [RECALL_SEQUENCE_KEY, "RCL-"],
] as const) {
  registerSequence({ key, appKey: LOTS_APP_KEY, prefix, padding: 5 });
}

// One sequence per item that keeps its own numbers (itemLotSequence).
registerSequenceFamily({
  key: itemLotSequence(""),
  appKey: LOTS_APP_KEY,
  prefix: "",
  padding: 5,
});

/** Route middleware: 403 APP_DISABLED while the Lots app is off. */
export const requireLotsApp = () => requireWorkspaceApp(LOTS_APP_KEY);

export function isLotsAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, LOTS_APP_KEY);
}

/** After the commit: tells open clients to refetch. */
export function publishLotsChange(event: LotsChangedEvent) {
  return publishEvent(LOTS_CHANGED_EVENT, event);
}
