import { subscribeToEvent } from "../events";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import {
  PURCHASING_CHANGED_EVENT,
  type PurchasingChangedEvent,
  type PurchasingRecordType,
} from "./types";

// The Purchasing app's realtime hint: PURCHASING_CHANGED with the record's
// type and id, never a price, to members who may read that kind of record and
// see the project of the order.

const READ_PERMISSION: Record<PurchasingRecordType, Need> = {
  supplier: { supplier: ["read"] },
  purchase_order: { purchase_order: ["read"] },
  rfq: { rfq: ["read"] },
  supplier_quote: { rfq: ["read"] },
  supplier_return: { purchase_order: ["read"] },
};

void subscribeToEvent<PurchasingChangedEvent>(
  PURCHASING_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PURCHASING_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
        projectId: data.projectId,
      },
      needed,
    );
  },
);
