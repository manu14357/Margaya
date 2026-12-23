import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { COURSE_RECORD_TYPE, TRAINING_EVENTS } from "./types";

// The audit log of the Training app: courses published, archived and
// deleted, who a course was assigned to, and completions taken back. Never
// a score; the events don't carry one.

type Data = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : null);

const pick = (data: Data, keys: readonly string[]) =>
  Object.fromEntries(
    keys.flatMap((key) =>
      data[key] === undefined ? [] : [[key, data[key]] as const],
    ),
  );

function audit(
  action: (typeof TRAINING_EVENTS)[keyof typeof TRAINING_EVENTS] & AuditAction,
  idKey: string,
  metadata: readonly string[],
) {
  void subscribeToEvent<Data>(action, async (data) => {
    const workspaceId = text(data?.workspaceId);
    const userId = text(data?.userId);
    if (!workspaceId || !userId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId,
        action,
        target: {
          type: COURSE_RECORD_TYPE,
          id: text(data[idKey]),
          label: text(data.title) ?? "",
        },
        metadata: pick(data, metadata),
        actor: { userId },
      }),
    );
  });
}

audit(TRAINING_EVENTS.courseCreated, "courseId", []);
audit(TRAINING_EVENTS.courseStatusChanged, "courseId", ["from", "to"]);
audit(TRAINING_EVENTS.courseDeleted, "courseId", []);
audit(TRAINING_EVENTS.assigned, "courseId", [
  "assignmentId",
  "targetKind",
  "targetId",
  "dueOn",
]);
audit(TRAINING_EVENTS.unassigned, "courseId", [
  "assignmentId",
  "targetKind",
  "targetId",
]);
audit(TRAINING_EVENTS.completionRemoved, "courseId", [
  "completionId",
  "personId",
  "skillRemoved",
]);
