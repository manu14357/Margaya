import { ATTENDANCE_EVENTS } from "../attendance/types";
import { subscribeToEvent } from "../events";
import { TIME_WEEK_EVENTS } from "../time-week/types";
import { hintRecordReaders, type Need } from "../ws/record-hints";
import {
  PEOPLE_CHANGED_EVENT,
  type PeopleChangedEvent,
  type PeopleRecordType,
} from "./types";

// The People app's realtime hint: PEOPLE_CHANGED with ids, never a price, a cost or a
// person's details, to members who may read that kind of record and see its
// project, when it has one.

const READ_PERMISSION: Record<PeopleRecordType, Need> = {
  people: { people: ["read"] },
  absence: { people: ["read"] },
  skill: { skill: ["read"] },
  attendance: { people: ["read"] },
  time_week: { people: ["read"] },
  contractor: { people: ["read"] },
  // Readers refetch and see only what the list route allows them.
  suggestion: { suggestion: ["read"] },
};

void subscribeToEvent<PeopleChangedEvent>(
  PEOPLE_CHANGED_EVENT,
  async (data) => {
    const needed = data && READ_PERMISSION[data.recordType];
    if (!needed) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PEOPLE_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
        projectId: data.projectId,
      },
      needed,
    );
  },
);

// Clocking, corrections and weeks reach the same screens even where a
// writer publishes no people.changed; a pair within the window is one hint.
// Downloads change nothing on screen.
for (const [name, recordType, idField] of [
  [ATTENDANCE_EVENTS.clockedIn, "attendance", "entryId"],
  [ATTENDANCE_EVENTS.clockedOut, "attendance", "entryId"],
  [ATTENDANCE_EVENTS.corrected, "attendance", "entryId"],
  ...Object.values(TIME_WEEK_EVENTS).map(
    (event) => [event, "time_week", "weekId"] as const,
  ),
] as const) {
  void subscribeToEvent<Record<string, unknown>>(name, async (data) => {
    const workspaceId = data?.workspaceId;
    const recordId = data?.[idField];
    if (typeof workspaceId !== "string" || typeof recordId !== "string") return;
    await hintRecordReaders(
      { workspaceId, type: "PEOPLE_CHANGED", recordType, recordId },
      READ_PERMISSION[recordType],
    );
  });
}
