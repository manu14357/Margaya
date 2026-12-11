// The Inventory app's door to the shared platform frame: the app gate, the
// numbering service, history and the clean-up of a deleted record. Every
// inventory-* folder goes through these names.

import { registerSequence } from "../numbering/definitions";
import {
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} from "../workspace-app/gate";
import {
  COUNT_SEQUENCE_KEY,
  DOCUMENT_SEQUENCE_KEYS,
  INVENTORY_APP_KEY,
  KANBAN_SEQUENCE_KEY,
} from "./types";

export { raiseSequencePastNumber, takeNextNumber } from "../numbering/service";
export { recordEvent } from "../record-event";
export { removeRecordData } from "../record-link/service";

for (const [key, prefix] of [
  [DOCUMENT_SEQUENCE_KEYS.receipt, "RC-"],
  [DOCUMENT_SEQUENCE_KEYS.shipment, "SH-"],
  [DOCUMENT_SEQUENCE_KEYS.transfer, "TR-"],
  [DOCUMENT_SEQUENCE_KEYS.adjustment, "AD-"],
  [DOCUMENT_SEQUENCE_KEYS.issue, "IS-"],
  [COUNT_SEQUENCE_KEY, "CT-"],
  [KANBAN_SEQUENCE_KEY, "KB-"],
] as const) {
  registerSequence({ key, appKey: INVENTORY_APP_KEY, prefix, padding: 5 });
}

/** Route middleware: 403 APP_DISABLED while the Inventory app is off. */
export const requireInventoryApp = () => requireWorkspaceApp(INVENTORY_APP_KEY);

export function isInventoryAppOn(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, INVENTORY_APP_KEY);
}
