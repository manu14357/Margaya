import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import {
  DRAWING_CHANGED,
  DRAWING_RECORD_TYPE,
  type DrawingEvent,
} from "./types";

// Open drawings refresh for everyone who may read inspection plans (ids
// only); a deleted drawing is in the audit log.

const READERS = [{ inspection_plan: ["read"] }] as const;

void subscribeToEvent<DrawingEvent>(DRAWING_CHANGED, async (data) => {
  if (!data?.workspaceId) return;
  await hintRecordReaders(
    {
      workspaceId: data.workspaceId,
      type: "QUALITY_CHANGED",
      recordType: DRAWING_RECORD_TYPE,
      recordId: data.drawingId,
    },
    READERS,
  );
  if (data.change !== "deleted") return;
  await trackAudit(async () =>
    recordAudit({
      workspaceId: data.workspaceId,
      action: "quality.drawing_deleted",
      target: {
        type: DRAWING_RECORD_TYPE,
        id: data.drawingId,
        label: data.number,
      },
      metadata: null,
      actor: { userId: data.userId },
    }),
  );
});
