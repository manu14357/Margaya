// The Service app's door to the shared platform frame. Every folder of the
// app goes through these names.

import { publishEvent } from "../events";
import { registerSequence } from "../numbering/definitions";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  SERVICE_APP_KEY,
  SERVICE_CHANGED_EVENT,
  SERVICE_CONTRACT_RECORD_TYPE,
  SERVICE_JOB_RECORD_TYPE,
  SERVICE_RETURN_RECORD_TYPE,
  type ServiceChangedEvent,
  type ServiceEvent,
  type ServiceEventName,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

for (const [key, prefix] of [
  [SERVICE_JOB_RECORD_TYPE, "SJ-"],
  [SERVICE_RETURN_RECORD_TYPE, "RMA-"],
  [SERVICE_CONTRACT_RECORD_TYPE, "SC-"],
] as const) {
  registerSequence({ key, appKey: SERVICE_APP_KEY, prefix, padding: 5 });
}

/** Route middleware: 403 APP_DISABLED while the Service app is off. */
export const requireServiceApp = () => requireWorkspaceApp(SERVICE_APP_KEY);

export function isServiceAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, SERVICE_APP_KEY);
}

/** After the commit: tells open clients to refetch. */
export function publishServiceChange(event: ServiceChangedEvent) {
  return publishEvent(SERVICE_CHANGED_EVENT, event);
}

/** After the commit: tells activity, webhooks, notifications and rules. */
export function publishServiceEvent(
  name: ServiceEventName,
  event: ServiceEvent,
) {
  return publishEvent(name, event);
}
