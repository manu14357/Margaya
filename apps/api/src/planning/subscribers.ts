import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import { PLANNING_CHANGED_EVENT, type PlanningChangedEvent } from "./types";

// The Planning app's realtime hint: PLANNING_CHANGED with ids only, to
// members who may read planning. Screens refetch what they show.

void subscribeToEvent<PlanningChangedEvent>(
  PLANNING_CHANGED_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PLANNING_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId ?? null,
      },
      { planning: ["read"] },
    );
  },
);
