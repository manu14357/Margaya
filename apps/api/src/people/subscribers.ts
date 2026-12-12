import { subscribeToEvent } from "../events";
import { usersWhoCanSeeProject } from "../project/visibility";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import {
  PEOPLE_CHANGED_EVENT,
  type PeopleChangedEvent,
  type PeopleRecordType,
} from "./types";

// The People app's realtime hint: PEOPLE_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<
  PeopleRecordType,
  Record<string, readonly string[]>
> = {
  people: { people: ["read"] },
  absence: { people: ["read"] },
  skill: { skill: ["read"] },
  attendance: { people: ["read"] },
  time_week: { people: ["read"] },
};

void subscribeToEvent<PeopleChangedEvent>(
  PEOPLE_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    const hint = {
      type: "PEOPLE_CHANGED",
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
