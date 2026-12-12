import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import "./triggers";
import {
  SCHEDULE_CHANGED_EVENT,
  type ScheduleChangedEvent,
  type ScheduleRecordType,
} from "./types";

// The Scheduling app's realtime hint: SCHEDULE_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<
  ScheduleRecordType,
  Record<string, readonly string[]>
> = {
  schedule: { schedule: ["read"] },
  calendar: { schedule: ["read"] },
  staffing: { schedule: ["read"] },
};

void subscribeToEvent<ScheduleChangedEvent>(
  SCHEDULE_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    const hint = {
      type: "SCHEDULE_CHANGED",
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
