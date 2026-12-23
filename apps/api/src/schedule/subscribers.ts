import { subscribeToEvent } from "../events";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import "./triggers";
import {
  SCHEDULE_CHANGED_EVENT,
  SCHEDULE_PUBLISHED_EVENT,
  type ScheduleChangedEvent,
  type ScheduleRecordType,
} from "./types";

// The Scheduling app's realtime hint: SCHEDULE_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<ScheduleRecordType, Need> = {
  schedule: { schedule: ["read"] },
  calendar: { schedule: ["read"] },
  staffing: { schedule: ["read"] },
};

void subscribeToEvent<ScheduleChangedEvent>(
  SCHEDULE_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "SCHEDULE_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
        projectId: data.projectId,
      },
      needed,
    );
  },
);

// Publishing hints each changed order through Production; the plan's own
// "published" state is on the Scheduling screens.
void subscribeToEvent<{ workspaceId?: string }>(
  SCHEDULE_PUBLISHED_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "SCHEDULE_CHANGED",
        recordType: "schedule",
      },
      READ_PERMISSION.schedule,
    );
  },
);
