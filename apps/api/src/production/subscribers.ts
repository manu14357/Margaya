import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import {
  PRODUCTION_CHANGED_EVENT,
  type ProductionChangedEvent,
  type ProductionRecordType,
} from "./types";

// The Production app's realtime hint: PRODUCTION_CHANGED with ids, never a
// cost, to members who may read that kind of record and see the project of
// the order.

const READ_PERMISSION: Record<
  ProductionRecordType,
  Record<string, readonly string[]>
> = {
  work_order: { work_order: ["read"] },
  work_instruction: { work_instruction: ["read"] },
};

void subscribeToEvent<ProductionChangedEvent>(
  PRODUCTION_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    const hint = {
      type: "PRODUCTION_CHANGED",
      workspaceId: data.workspaceId,
      recordType: data.recordType,
      recordId: data.recordId,
      ...(data.operationId ? { operationId: data.operationId } : {}),
      ...(data.workCenterId ? { workCenterId: data.workCenterId } : {}),
    };
    const readers = await memberIdsWith(data.workspaceId, needed);
    for (const userId of data.projectId
      ? await usersWhoCanSeeProject(data.projectId, readers)
      : readers) {
      broadcastToUser(userId, hint);
    }
  },
);
