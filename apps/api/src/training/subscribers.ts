import {
  CONTROLLED_DOCUMENT_EVENTS,
  type ControlledDocumentEvent,
} from "../controlled-document/types";
import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import { retrainForRevision } from "./revisions";
import { TRAINING_CHANGED_EVENT, type TrainingChangedEvent } from "./types";

// The Training app's realtime hint: TRAINING_CHANGED with the record type
// and id only, never a score, to members who may read training.

void subscribeToEvent<TrainingChangedEvent>(
  TRAINING_CHANGED_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "TRAINING_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
      },
      { training: ["read"] },
    );
  },
);

// A controlled document's new revision in force asks the people who
// completed courses that read it to take them again (revisions.ts).
void subscribeToEvent<ControlledDocumentEvent>(
  CONTROLLED_DOCUMENT_EVENTS.effective,
  async (data) => {
    if (!data?.workspaceId) return;
    await retrainForRevision(data);
  },
);
