import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import {
  SERVICE_CHANGED_EVENT,
  type ServiceChangedEvent,
  type ServiceRecordType,
} from "./types";

// The Service app's realtime hint: SERVICE_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<
  ServiceRecordType,
  Record<string, readonly string[]>
> = {
  service_job: { service_job: ["read"] },
  service_unit: { service_unit: ["read"] },
  service_return: { service_return: ["read"] },
};

void subscribeToEvent<ServiceChangedEvent>(
  SERVICE_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    const hint = {
      type: "SERVICE_CHANGED",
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
