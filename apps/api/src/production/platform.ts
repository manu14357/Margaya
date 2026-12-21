// The Production app's door to the shared platform frame. Every folder of
// the app goes through these names.

import { publishEvent } from "../events";
import { registerSequence } from "../numbering/definitions";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  MATERIAL_REQUEST_RECORD_TYPE,
  OPERATION_BATCH_RECORD_TYPE,
  PRODUCTION_APP_KEY,
  PRODUCTION_CHANGED_EVENT,
  type ProductionChangedEvent,
  WORK_INSTRUCTION_RECORD_TYPE,
  WORK_ORDER_RECORD_TYPE,
  type WorkOrderEvent,
  type WorkOrderEventName,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

for (const [key, prefix] of [
  [WORK_ORDER_RECORD_TYPE, "WO-"],
  [WORK_INSTRUCTION_RECORD_TYPE, "WI-"],
  [OPERATION_BATCH_RECORD_TYPE, "OB-"],
  [MATERIAL_REQUEST_RECORD_TYPE, "MR-"],
] as const) {
  registerSequence({ key, appKey: PRODUCTION_APP_KEY, prefix, padding: 5 });
}

/** Route middleware: 403 APP_DISABLED while the Production app is off. */
export const requireProductionApp = () =>
  requireWorkspaceApp(PRODUCTION_APP_KEY);

export function isProductionAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, PRODUCTION_APP_KEY);
}

/** After the commit: tells open clients to refetch the record. */
export function publishProductionChange(event: ProductionChangedEvent) {
  return publishEvent(PRODUCTION_CHANGED_EVENT, event);
}

/** After the commit: tells activity, webhooks, notifications and rules. */
export function publishWorkOrderEvent(
  name: WorkOrderEventName,
  event: WorkOrderEvent,
) {
  return publishEvent(name, event);
}
