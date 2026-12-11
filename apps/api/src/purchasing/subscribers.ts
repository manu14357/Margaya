import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import {
  PURCHASING_CHANGED_EVENT,
  type PurchasingChangedEvent,
  type PurchasingRecordType,
} from "./types";

// The Purchasing app's realtime hint: PURCHASING_CHANGED with the record's
// type and id, never a price, to members who may read that kind of record and
// see the project of the order.

const READ_PERMISSION: Record<
  PurchasingRecordType,
  Record<string, readonly string[]>
> = {
  supplier: { supplier: ["read"] },
  purchase_order: { purchase_order: ["read"] },
  rfq: { rfq: ["read"] },
  supplier_quote: { rfq: ["read"] },
};

void subscribeToEvent<PurchasingChangedEvent>(
  PURCHASING_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    const hint = {
      type: "PURCHASING_CHANGED",
      workspaceId: data.workspaceId,
      recordType: data.recordType,
      recordId: data.recordId,
    };
    const readers = await memberIdsWith(data.workspaceId, needed);
    for (const userId of data.projectId
      ? await usersWhoCanSeeProject(data.projectId, readers)
      : readers) {
      broadcastToUser(userId, hint);
    }
  },
);
