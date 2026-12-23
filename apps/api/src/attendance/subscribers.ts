import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import {
  ATTENDANCE_EVENTS,
  ATTENDANCE_RECORD_TYPE,
  type AttendanceEvent,
} from "./types";

// Times a person wrote instead of the clock, and downloads of them, are
// written to the audit log: whose, which entry and what was done, never the
// reason.

void subscribeToEvent<AttendanceEvent>(
  ATTENDANCE_EVENTS.corrected,
  async (data) => {
    if (!data?.workspaceId || !data.entryId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: ATTENDANCE_EVENTS.corrected,
        target: { type: ATTENDANCE_RECORD_TYPE, id: data.entryId },
        metadata: { personId: data.personId, change: data.change },
        actor: { userId: data.userId },
      }),
    );
  },
);

void subscribeToEvent<{
  workspaceId: string;
  userId: string;
  from: string;
  to: string;
  rows: number;
}>(ATTENDANCE_EVENTS.exported, async (data) => {
  if (!data?.workspaceId) return;
  await trackAudit(() =>
    recordAudit({
      workspaceId: data.workspaceId,
      action: ATTENDANCE_EVENTS.exported,
      target: { type: ATTENDANCE_RECORD_TYPE, id: data.workspaceId },
      metadata: { from: data.from, to: data.to, rows: data.rows },
      actor: { userId: data.userId },
    }),
  );
});
